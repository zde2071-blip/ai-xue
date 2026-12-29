"""Check release artifacts without installing or opening a visible window."""
import argparse
import platform
import plistlib
from filecmp import cmp
from pathlib import Path
import subprocess
import sys
import tempfile

from backend_smoke import check

DESKTOP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DESKTOP))
from resources import OUT, ROOT, PYTHON_SOURCES, VERSION, copy_assets, python_source_path
from updates import mac_settings


def verify_assets(app):
    """Reject an internally consistent but stale shell or a stale frozen web bundle."""
    with tempfile.TemporaryDirectory() as temp:
        expected = Path(temp)
        copy_assets(expected)
        for file in expected.rglob('*'):
            if file.is_file():
                rel = file.relative_to(expected)
                assert cmp(file, app/rel, shallow=False), rel
        assert {p.relative_to(app) for p in (app/'web').rglob('*') if p.is_file()} == {
            p.relative_to(expected) for p in (expected/'web').rglob('*') if p.is_file()
        }
        assert not (app/'web/legacy').exists()
    print('PASS web assets, school directory and notices match the checkout')


def verify_files(folder):
    paths = [p for p in folder.rglob('*') if p.is_file()]
    for path in paths:
        assert not {'.local', '知识库', '.env', 'provider.json', 'desktop.port', '.git', 'xjtlu-real-spec.json',
                    'package-lock.json', 'desktop.lock', 'tests', 'StudyTest.app'} & set(path.relative_to(folder).parts), path.name
    return paths


def verify_bundle(local, mounted):
    """Compare file bytes and symlink destinations, without following framework links."""
    def paths(root):
        return {item.relative_to(root) for item in root.rglob('*') if item.is_symlink() or item.is_file()}

    files = paths(local)
    assert files and files == paths(mounted), 'Mac application contents differ'
    for rel in files:
        left, right = local / rel, mounted / rel
        assert left.is_symlink() == right.is_symlink(), rel
        if left.is_symlink():
            assert left.readlink() == right.readlink(), rel
        else:
            assert cmp(left, right, shallow=False), rel
    print('PASS local app and mounted DMG match across', len(files), 'files and symlinks')


def mac():
    image = OUT / f'AI-Xue-{VERSION}-macOS-{platform.machine()}.dmg'
    subprocess.run(['hdiutil', 'verify', '-quiet', image], check=True)
    with tempfile.TemporaryDirectory() as temp:
        mount = Path(temp)/'mounted'
        mount.mkdir()
        subprocess.run(['hdiutil', 'attach', image, '-quiet', '-readonly', '-nobrowse', '-noautoopen',
                        '-mountpoint', mount], check=True)
        try:
            app = mount/'AI 学.app'
            subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
            subprocess.run(['plutil', '-lint', app/'Contents/Info.plist'], check=True)
            metadata = plistlib.loads((app/'Contents/Info.plist').read_bytes())
            assert metadata['CFBundleVersion'] == VERSION
            assert mac_settings(platform.machine()).items() <= metadata.items()
            assert (app/'Contents/Frameworks/Sparkle.framework/Sparkle').is_file()
            verify_bundle(OUT/app.name, app)
            verify_files(app/'Contents/Resources')
            verify_assets(app/'Contents/Resources/service/_internal')
            assert cmp(app/'Contents/Resources/school-reader.js', DESKTOP/'shared/school-reader.js', shallow=False)
            check([str(app/'Contents/Resources/service/ai-xue-service')])
        finally:
            subprocess.run(['hdiutil','detach','-quiet',mount],check=True)
    print('PASS disk image, signature, app payload and isolated mounted service')


def windows(tool):
    installer = OUT / f'AI-Xue-{VERSION}-Windows-x64.exe'
    source = OUT/'windows-x64'
    paths = verify_files(source)
    verify_assets(source/'app')
    for name in PYTHON_SOURCES:
        rel = name+'.py'
        assert cmp(python_source_path(name), source/'app'/rel, shallow=False), rel
    assert cmp(DESKTOP/'backend.py', source/'app/desktop/backend.py', shallow=False)
    assert (DESKTOP/'shared/school-reader.js').read_bytes() in (source/'Study.exe').read_bytes()
    for key in ('Study.exe', 'runtime/python.exe', 'WebView2Loader.dll', 'BouncyCastle.Cryptography.dll', 'app/server.py',
                'app/desktop/backend.py', 'app/web/index.html', 'app/data/universities.json.gz'):
        assert source/key in paths
    with tempfile.TemporaryDirectory() as temp:
        dest = Path(temp)
        subprocess.run([tool,'t',installer],stdout=subprocess.DEVNULL,check=True)
        subprocess.run([tool,'x','-o'+temp,'-y',installer],stdout=subprocess.DEVNULL,check=True)
        for file in paths:
            rel = file.relative_to(source)
            assert cmp(file,dest/rel,shallow=False), rel
        for file in dest.rglob('*'):
            rel = file.relative_to(dest)
            if file.is_file() and rel.parts[0] != '$PLUGINSDIR' and rel.name != 'Uninstall.exe':
                assert (source/rel).is_file(), rel
        assert (dest/'Uninstall.exe').exists()
    print('PASS NSIS integrity and',len(paths),'byte-identical application files')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--mac', action='store_true')
    parser.add_argument('--windows', metavar='7ZZ', help='path to 7zz or 7z')
    options = parser.parse_args()
    if options.mac:
        mac()
    if options.windows:
        windows(options.windows)
    if not options.mac and not options.windows:
        parser.error('Choose --mac and/or --windows PATH')
