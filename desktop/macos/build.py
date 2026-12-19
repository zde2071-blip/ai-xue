"""Run with a clean native Python environment. Outputs stay under desktop/build."""
import argparse
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from resources import ROOT, OUT, NAME, VERSION, checksum
from freeze import freeze


def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)


def icon(work, target):
    icons = work / 'Study.iconset'
    icons.mkdir()
    svg = (ROOT / 'web/favicon.svg').read_text()
    (work/'icon.svg').write_text(svg.replace('viewBox=', 'width="1024" height="1024" viewBox='))
    run('sips', '-s', 'format', 'png', work/'icon.svg', '--out', work/'icon.png')
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            name = 'icon_%sx%s%s.png' % (size, size, '@2x' if scale == 2 else '')
            run('sips', '--resampleWidth', str(size * scale), work/'icon.png', '--out', icons/name)
    run('iconutil', '-c', 'icns', icons, '-o', target)


def build(test=False, reuse=False, sample=False, reading=False, offline=False):
    arch = platform.machine()
    service = OUT / 'mac-service' if reuse else freeze(reading, offline)
    if reading and not (service / '_internal/data/translation-models/ecdict.sqlite3').is_file():
        raise RuntimeError('Re-freeze the service with --reading before reusing it.')
    run('lipo', service/'ai-xue-service', '-verify_arch', arch)
    name = ('SampleTest' if test else NAME+'体验') if sample else ('StudyTest' if test else NAME)
    with tempfile.TemporaryDirectory(dir=OUT) as root:
        work = Path(root)
        image = work / 'image'
        app = image / (name+'.app')
        contents = app/'Contents'
        resources = contents/'Resources'
        resources.mkdir(parents=True)
        binary = contents/'MacOS'/'Study'
        binary.parent.mkdir()
        metadata = dict(CFBundleExecutable=binary.name, CFBundleName=name, CFBundleDisplayName=name,
                        CFBundleIdentifier='local.ai-xue.desktop' + ('.sample' if sample else '') + ('.test' if test else ''),
                        CFBundleShortVersionString=VERSION, CFBundleVersion=VERSION, CFBundlePackageType='APPL',
                        CFBundleDevelopmentRegion='zh-Hans', CFBundleLocalizations=['zh-Hans', 'en'],
                        LSMinimumSystemVersion='14.0', NSPrincipalClass='NSApplication',
                        NSAppTransportSecurity={'NSAllowsLocalNetworking': True},
                        LSApplicationCategoryType='public.app-category.education',
                        NSHighResolutionCapable=True, NSSupportsAutomaticGraphicsSwitching=True)
        args = ['xcrun', '--sdk', 'macosx', 'swiftc', '-parse-as-library', '-swift-version', '5',
                '-warnings-as-errors', '-target', arch + '-apple-macos14.0']
        files = sorted(HERE.glob('*.swift'))
        if sample:
            args.extend(['-D', 'AIXUE_SAMPLE'])
            run(sys.executable, '-I', HERE.parent/'tests/preview.py', '--make-sample', resources/'sample')
        if test:
            metadata['LSBackgroundOnly'] = True
            args.extend(['-D', 'AIXUE_TEST'])
            files.append(HERE.parent/'tests/MacTest.swift')
        else:
            metadata['CFBundleIconFile'] = 'Study.icns'
            icon(work, resources/'Study.icns')
            args.extend(['-O', '-whole-module-optimization'])
        run(*args, *files, '-o', binary)
        run('lipo', binary, '-verify_arch', arch)
        run('strip', '-x', binary)
        shutil.copytree(service, resources/'service', symlinks=True)
        shutil.copyfile(HERE.parent/'shared/school-reader.js', resources/'school-reader.js')
        (contents/'Info.plist').write_bytes(plistlib.dumps(metadata))
        run('plutil', '-lint', contents/'Info.plist')
        run('codesign', '--force', '--timestamp=none', '--sign', '-', '--options', 'runtime', app)
        run('codesign', '--verify', '--strict', '--deep', app)
        if not test and not sample:
            (image/'Applications').symlink_to('/Applications')
            dmg = work / f'AI-Xue-{VERSION}-macOS-{arch}.dmg'
            run('hdiutil', 'create', '-quiet', '-volname', NAME, '-fs', 'HFS+',
                '-srcfolder', image, '-format', 'UDZO', dmg)
            run('hdiutil', 'verify', '-quiet', dmg)
            dmg.replace(OUT/dmg.name)
            print('Verified', dmg.name, checksum(OUT/dmg.name))
        target = OUT/app.name
        if target.exists():
            shutil.rmtree(target)
        app.rename(target)
        print('Verified', target)
        return target


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--test', action='store_true', help='build hidden WebKit fixture runner only')
    parser.add_argument('--reuse-service', action='store_true', help='reuse the last frozen backend during native development')
    parser.add_argument('--sample', action='store_true', help='build a separate Mac app with isolated sample data')
    parser.add_argument('--reading', action='store_true', help='include offline English/Chinese translation')
    parser.add_argument('--offline', action='store_true', help='use verified local archive caches only')
    flags = parser.parse_args()
    build(flags.test, flags.reuse_service, flags.sample, flags.reading, flags.offline)
