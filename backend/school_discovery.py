"""Resolve public school entry points from the local ROR index and official pages."""
from html.parser import HTMLParser
from http.client import HTTPSConnection, HTTPException
import ipaddress
import re
import socket
import ssl
import time
from urllib.parse import urljoin, urlsplit

import certifi
from school_directory import catalog
from storage_core import Problem

XJTLU = '03zmrmn05'
XJTLU_LEARNING_MALL = 'https://core.xjtlu.edu.cn'
XJTLU_ETD = 'https://etd.xjtlu.edu.cn/index.html#'


def school_id(value):
    """Legacy imports used the connector name before a directory ID was stored."""
    return XJTLU if value == 'xjtlu' else value


SITES = {
    'exams': ('e-Bridge', 'https://ebridge.xjtlu.edu.cn/'),
    'courses': ('Learning Mall Core', XJTLU_LEARNING_MALL + '/'),
    'papers': ('ETD · Past Exam Papers', XJTLU_ETD + '/Search'),
}
PATTERNS = {
    'exams': re.compile(r'\bexam(?:ination)?s? (?:time ?tables?|schedules?|dates?|arrangements|portal)\b|考试(安排|时间|查询|日程)|考务', re.I),
    'courses': re.compile(r'\b(canvas|moodle|brightspace|blackboard|lms|vle)\b|learning (?:management|mall|environment)|教学平台|学习平台|网络教学', re.I),
    'papers': re.compile(r'\b(?:past|previous|old|sample) (?:exam(?:ination)?s? )?papers?\b|\bexam(?:ination)? papers?\b|历年(试卷|真题)|往年真题', re.I),
}
HUB = re.compile(r'current students|^students?$|student (?:portal|hub|resources|services|intranet)|library|digital learning|registrar|registry|assessments?|examinations?|在校生|学生门户|图书馆|教务|考试中心', re.I)
DIRECTORIES = {
    'students': re.compile(r'current students|students?|student (?:portal|hub|intranet)|在校生|学生门户',re.I),
    'library': re.compile(r'(?:university )?library|图书馆',re.I),
}


def safe_link(url, domain):
    """Only direct, public HTTPS navigation. The client never supplies a destination."""
    if not isinstance(url, str) or len(url) > 360 or not url.isascii() or re.search(r'[\s\\?#@;\x00-\x1f\x7f]', url):
        return False
    try:
        u = urlsplit(url)
        return (u.scheme == 'https' and re.fullmatch(r'[a-z0-9.-]+', u.netloc) is not None
                and '.' in domain and (u.hostname == domain or u.hostname.endswith('.' + domain))
                and not re.search(r'logout|signout|unsubscribe|delete|token|session|redirect', u.path, re.I))
    except ValueError:
        return False


class PublicHTTPS(HTTPSConnection):
    def connect(self):
        addresses = socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM)
        for *_, address in addresses:
            ip = ipaddress.ip_address(address[0])
            if not ip.is_global or ip.is_multicast or ip.is_reserved or getattr(ip, 'ipv4_mapped', None):
                raise ValueError
        if not addresses:
            raise ValueError
        raw = socket.create_connection((addresses[0][-1][0], 443), timeout=self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except Exception:
            raw.close()
            raise


def fetch_public(url, domain, deadline):
    for _ in range(3):
        if not safe_link(url, domain) or time.monotonic() >= deadline:
            break
        parts = urlsplit(url)
        conn = PublicHTTPS(parts.hostname, timeout=4, context=ssl.create_default_context(cafile=certifi.where()))
        try:
            conn.request('GET', parts.path or '/', headers={'Accept': 'text/html', 'User-Agent': 'AI-Xue/1.0'})
            response = conn.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                url = urljoin(url, response.getheader('Location', ''))
                continue
            if response.status != 200 or response.headers.get_content_type() != 'text/html':
                break
            body = bytearray()
            while len(body) < 700000 and time.monotonic() < deadline:
                chunk = response.read1(32768)
                if not chunk:
                    break
                body.extend(chunk)
            return url, body.decode('utf-8', 'replace')
        finally:
            conn.close()
    return url, ''


class Links(HTMLParser):
    def __init__(self, base, domain):
        super().__init__()
        self.base, self.domain, self.links = base, domain, {}
        self.href = self.label = ''

    def handle_starttag(self, tag, attrs):
        if tag == 'a':
            attr = dict(attrs)
            self.href = attr.get('href') or ''
            self.label = attr.get('aria-label') or attr.get('title') or ''
        elif tag == 'img' and self.href and not self.label.strip():
            self.label = dict(attrs).get('alt') or ''

    def handle_data(self, data):
        if self.href and len(self.label) < 120:
            self.label += data[:120]

    def handle_endtag(self, tag):
        if tag != 'a' or not self.href:
            return
        href, self.href = self.href.strip().split('#', 1)[0], ''
        if not href or len(self.links) >= 400:
            return
        try:
            link = urljoin(self.base, href)
        except ValueError:
            return
        label = ' '.join(self.label.split())
        if label and len(label) <= 100 and safe_link(link, self.domain):
            self.links[link] = label


def discover(ident):
    ident = school_id(ident)
    db = catalog()
    if not isinstance(ident, str) or ident not in db.records:
        raise Problem('请从高校目录中选择学校。')
    result = {'school': db.choice(ident), 'sites': {}, 'connector': '', 'home': '', 'directories': {}}
    if ident == XJTLU:
        result.update(connector='xjtlu', home='https://www.xjtlu.edu.cn/',
                      sites={k: {'label': name, 'url': url} for k, (name, url) in SITES.items()})
        return result
    official = db.website(ident, safe_link)
    if not official:
        return result
    home, domain = official
    result['home'] = home
    # Only follow links published by the school. Explore student and library
    # hubs separately so a long list of library branches cannot eat the budget.
    todo, visited, scores = [(0, home)], set(), {}
    result['public_read'] = False
    deadline = time.monotonic() + 12
    while todo and len(visited) < 9 and time.monotonic() < deadline:
        depth, url = todo.pop(0)
        if url in visited:
            continue
        visited.add(url)
        try:
            base, html = fetch_public(url, domain, deadline)
            if not html or not safe_link(base, domain):
                continue
            result['public_read'] = True
            page = Links(base, domain)
            page.feed(html)
        except (ValueError, OSError, HTTPException):
            continue
        hubs = set()
        for href, label in page.links.items():
            parts = urlsplit(href)
            words = re.sub(r'[-_/.\s]+',' ',label).strip()
            path = re.sub(r'[-_/.\s]+',' ',parts.hostname + parts.path).strip()
            if re.search(r'\b(news|events?|jobs?|careers?|training|workshops?|maintenance|outage)\b|招聘|新闻|讲座',words+' '+path,re.I):
                continue
            for kind, pattern in DIRECTORIES.items():
                if pattern.fullmatch(words):
                    result['directories'].setdefault(kind, {'label':label,'url':href,'source':base})
            for kind, pattern in PATTERNS.items():
                match = pattern.search(words)
                if not match and not pattern.search(path):
                    continue
                score = (3 if match else 0) + bool(pattern.search(path)) + (2 if pattern.fullmatch(words) else 0)
                if score > scores.get(kind,0):
                    scores[kind] = score
                    result['sites'][kind] = {'label': label, 'url': href, 'source': base}
            hub = HUB.search(words)
            if depth<2 and hub and href not in visited and hub[0].lower() not in hubs:
                hubs.add(hub[0].lower())
                todo.append((depth+1,href))
        if all(scores.get(k,0)>=3 for k in PATTERNS):
            break
    return result
