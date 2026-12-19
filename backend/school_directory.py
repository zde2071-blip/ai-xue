"""Local lookup of institution names. A match identifies a school, never a sign-in URL."""
from bisect import bisect_left
from collections import defaultdict
from functools import lru_cache
import gzip
import json
from pathlib import Path
import re
import unicodedata


def normalized(name):
    return ''.join(c for c in unicodedata.normalize('NFKC', name).casefold() if c.isalnum())


def label_key(value):
    return normalized(re.sub('^the +', '', value.strip(), flags=re.I))


class Catalog:
    def __init__(self):
        self.records = {}
        self.index = defaultdict(list)
        self.domains = defaultdict(list)
        base = Path(__file__).resolve().parent
        root = base.parent if base.name == 'backend' else base
        path = root / 'data' / 'universities.json.gz'
        with gzip.open(path, 'rt', encoding='utf-8') as file:
            for line in file:
                ident, name, country, city, domains, sites, labels = json.loads(line)
                self.records[ident] = (name, country, city, domains, sites)
                for domain in domains:
                    self.domains[domain].append(ident)
                for key in {label_key(label) for label in [name, *labels]}:
                    if len(key) >= 2:
                        self.index[key].append(ident)
        for label in ('西浦', '西交利物浦', '西交利物浦大學'):
            self.index[label_key(label)].extend(self.domains.get('xjtlu.edu.cn', []))
        self.keys = sorted(self.index)

    def exact(self, query):
        domain = self.domains.get(query.lower())
        if domain:
            return domain
        return self.index.get(label_key(query), [])

    def choice(self, ident):
        name, country, city, domains, _ = self.records[ident]
        return {'id':ident, 'name':name, 'country':country, 'city':city,
                'domain':domains[0] if domains else ''}

    def suggest(self, name, limit=8):
        # Prefix lookup over ALL labels (including other languages), with exact matches first.
        # A partial match is never a sufficient reason to choose a school on the user's behalf.
        key = label_key(name)
        if len(key) < 2:
            return []
        exact = self.exact(name)
        candidates = set(exact)
        start = bisect_left(self.keys,key)
        for label in self.keys[start:start+80]:
            if not label.startswith(key):
                break
            candidates.update(self.index[label])
        def rank(ident):
            title, _, _, domains, _ = self.records[ident]
            return ident not in exact, not domains, label_key(title) != key, len(title), title, ident
        return [self.choice(ident) for ident in sorted(candidates,key=rank)[:limit]]

    def website(self, ident, valid_link):
        if ident not in self.records:
            return None
        _, _, _, domains, sites = self.records[ident]
        pairs = {(url, domain) for site in sites for url in (site.replace('http://','https://',1),)
                 for domain in domains if '.' in domain and valid_link(url,domain)}
        return pairs.pop() if len(pairs)==1 else None


@lru_cache(maxsize=1)
def catalog():
    return Catalog()
