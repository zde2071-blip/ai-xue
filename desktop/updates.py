"""Shared release metadata and pinned Sparkle build tools. Never publishes a release."""
import argparse
import base64
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree as ET

from resources import OUT, VERSION, checksum

ACCOUNT = 'local.ai-xue.desktop'
PUBLIC_KEY = 'gp5RicM/dA1PcYhssuficHI1Ux8VsM4Qr01wADTY+Uk='
RELEASES = 'https://github.com/zde2071-blip/ai-xue/releases'
LATEST = RELEASES + '/latest/download/'
SPARKLE = '2.11.0'
SHA = '34940e60a4f8a0b1c3bcbb8a6ecc15a0708b55d0b667e9a3bfc732df354bb89e'


def sparkle(work, offline=False):
    name = f'Sparkle-{SPARKLE}.tar.xz'
    path = OUT / 'deps' / name
    if not path.exists() and not offline:
        path.parent.mkdir(parents=True, exist_ok=True)
        download = work / name
        subprocess.run(['curl', '-fsSL', '--proto', '=https', '--proto-redir', '=https',
                        '--max-time', '180', '--retry', '2', '-o', download,
                        f'https://github.com/sparkle-project/Sparkle/releases/download/{SPARKLE}/{name}'], check=True)
        if checksum(download) != SHA:
            raise ValueError('Unexpected Sparkle archive')
        download.replace(path)
    if not path.is_file() or checksum(path) != SHA:
        raise ValueError(f'Missing or invalid {name}')
    target = work / 'sparkle'
    target.mkdir()
    subprocess.run(['tar', '-xf', path, '-C', target, 'bin', 'Sparkle.framework', 'LICENSE'], check=True)
    return target


def mac_settings(arch):
    return dict(SUFeedURL=LATEST + f'appcast-macos-{arch}.xml', SUPublicEDKey=PUBLIC_KEY,
                SUEnableAutomaticChecks=True, SUScheduledCheckInterval=43200,
                SUAllowsAutomaticUpdates=False, SUAutomaticallyUpdate=False, SUEnableSystemProfiling=False,
                SURequireSignedFeed=True, SUVerifyUpdateBeforeExtraction=True,
                SUAllowsKeyRotationBeforeExtraction=False)


def appcast(version, summary, url, signature, size):
    root = ET.Element('rss', version='2.0', attrib={'xmlns:sparkle':'http://www.andymatuschak.org/xml-namespaces/sparkle'})
    channel = ET.SubElement(root, 'channel')
    ET.SubElement(channel, 'title').text = 'AI 学'
    item = ET.SubElement(channel, 'item')
    ET.SubElement(item, 'title').text = 'AI 学 ' + version
    ET.SubElement(item, 'sparkle:version').text = version
    ET.SubElement(item, 'sparkle:shortVersionString').text = version
    ET.SubElement(item, 'sparkle:minimumSystemVersion').text = '14.0'
    ET.SubElement(item, 'description', {'sparkle:format':'plain-text'}).text = summary
    ET.SubElement(item, 'enclosure', {'url':url, 'length':str(size), 'type':'application/octet-stream',
                                      'sparkle:edSignature':signature})
    return ET.tostring(root, encoding='utf-8', xml_declaration=True)


def prepare(files, summary):
    if not summary.strip() or len(summary) > 60 or '\n' in summary:
        raise ValueError('请写一行不超过 60 字的更新说明')
    dest = OUT / 'releases' / ('v' + VERSION)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        raise FileExistsError(dest)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
        work = Path(temp)
        bin_dir = sparkle(work) / 'bin'
        key = subprocess.check_output([bin_dir/'generate_keys', '--account', ACCOUNT, '-p'], text=True).strip()
        if key != PUBLIC_KEY:
            raise ValueError('This key does not match the installed updater.')
        tool = [bin_dir/'sign_update', '--account', ACCOUNT]

        def sign(path):
            sig = subprocess.check_output([*tool, '-p', path], text=True).strip()
            subprocess.run([*tool, '--verify', path, sig], check=True)
            return sig

        stage = work / 'release'
        stage.mkdir()
        for source in files:
            match = re.fullmatch(r'AI-Xue-' + re.escape(VERSION) + r'-(macOS-(arm64|x86_64)\.dmg|Windows-x64\.exe)', source.name)
            if not match or source.is_symlink() or not source.is_file():
                raise ValueError(source)
            path = stage / source.name
            shutil.copyfile(source, path)
            size = path.stat().st_size
            url = f'{RELEASES}/download/v{VERSION}/{path.name}'
            if match[2]:
                subprocess.run(['hdiutil','verify','-quiet',path], check=True)
                feed = stage / f'appcast-macos-{match[2]}.xml'
                feed.write_bytes(appcast(VERSION, summary, url, sign(path), size))
                subprocess.run([*tool, feed], check=True)
                subprocess.run([*tool, '--verify', feed], check=True)
            else:
                manifest = work / 'windows.json'
                manifest.write_text(json.dumps(dict(version=VERSION, summary=summary, sha256=checksum(path),
                                                    size=size), ensure_ascii=False), encoding='utf-8')
                (stage/'windows-x64.json').write_text(json.dumps(dict(
                    payload=base64.b64encode(manifest.read_bytes()).decode(), signature=sign(manifest))))
        stage.rename(dest)
    print('Prepared locally:', dest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--summary', required=True)
    parser.add_argument('files', nargs='+', type=Path)
    args = parser.parse_args()
    prepare(args.files, args.summary)
