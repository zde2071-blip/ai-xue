"""Hidden WKWebView + real Sparkle install, with an ephemeral test key and isolated data."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import platform
from pathlib import Path
import plistlib
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import base64

DESKTOP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DESKTOP))
from resources import OUT
from updates import sparkle, mac_settings, appcast


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def exercise(mode, work, kit, service, public_key):
    root = work / mode
    web = root / 'web'
    web.mkdir(parents=True)
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=str(web)))
    origin = 'http://127.0.0.1:%s/' % server.server_port
    name = 'UpdateCheck.app'
    bundle_id = 'local.ai-xue.test.' + uuid.uuid4().hex
    receipt = root / 'relaunch'
    home = root / 'data'
    home.mkdir()

    def bundle(path, version, executable):
        contents = path / 'Contents'
        (contents/'MacOS').mkdir(parents=True)
        shutil.copy2(work/executable, contents/'MacOS/Probe')
        if executable == 'host':
            shutil.copytree(kit/'Sparkle.framework', contents/'Frameworks/Sparkle.framework', symlinks=True)
            shutil.copytree(service, contents/'Resources/service', symlinks=True)
        metadata = mac_settings(platform.machine())
        metadata.update(SUEnableAutomaticChecks=mode!='feed', SUFeedURL=origin+'feed.xml', SUPublicEDKey=public_key,
                        CFBundleExecutable='Probe', CFBundleIdentifier=bundle_id, CFBundleName='UpdateCheck',
                        CFBundleVersion=version, CFBundleShortVersionString=version, LSBackgroundOnly=True,
                        CFBundlePackageType='APPL', NSAppTransportSecurity={'NSAllowsLocalNetworking':True},
                        Receipt=str(receipt), TestMode=mode)
        (contents/'Info.plist').write_bytes(plistlib.dumps(metadata))
        run('codesign','-f','--timestamp=none','-s','-',path)

    bundle(root/name, '1.0.0', 'host')
    bundle(root/'next'/name, '1.0.1', 'receipt')
    archive = web/'app.zip'
    run('ditto','-c','-k','--keepParent',root/'next'/name,archive)
    sign = [kit/'bin/sign_update','--ed-key-file',work/'key']
    signature = subprocess.check_output([*sign,'-p',archive],text=True).strip()
    feed = web/'feed.xml'
    feed.write_bytes(appcast('1.0.1','签名测试',origin+archive.name,signature,archive.stat().st_size))
    run(*sign, feed)
    if mode == 'feed':
        feed.write_bytes(feed.read_bytes().replace('签名测试'.encode(),'错误签名'.encode()))
    if mode == 'archive':
        with archive.open('r+b') as stream:
            stream.write(b'XX')
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        run(root/name/'Contents/MacOS/Probe',origin,origin,origin,timeout=70,
            env={**os.environ,'AI_XUE_DATA_HOME':str(home)})
        if mode in ('valid','refuse'):
            for _ in range(60):
                if receipt.exists():
                    break
                time.sleep(.25)
            assert receipt.read_text() == 'ok'
        else:
            assert not receipt.exists()
            assert plistlib.loads((root/name/'Contents/Info.plist').read_bytes())['CFBundleVersion'] == '1.0.0'
    finally:
        server.shutdown()
        server.server_close()
    print('PASS', mode, flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--service', type=Path, default=OUT/'mac-service')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        kit = sparkle(work)
        key = work/'key'
        key.write_bytes(base64.b64encode(secrets.token_bytes(32)))
        public = subprocess.check_output(['swift','-e','''
            import CryptoKit
            import Foundation
            let seed = Data(base64Encoded:try! Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1])))!
            print(try! Curve25519.Signing.PrivateKey(rawRepresentation:seed).publicKey.rawRepresentation.base64EncodedString())
        ''',key],text=True).strip()
        compiler = ['xcrun','swiftc','-target',platform.machine()+'-apple-macos14.0']
        run(*compiler,'-parse-as-library','-swift-version','5','-D','AIXUE_TEST','-D','AIXUE_UPDATES',
            '-F',kit,'-framework','Sparkle','-Xlinker','-rpath','-Xlinker','@executable_path/../Frameworks',
            *sorted((DESKTOP/'macos').glob('*.swift')), DESKTOP/'tests/UpdateTest.swift','-o',work/'host')
        (work/'receipt.swift').write_text('''import Cocoa
            NSApplication.shared.setActivationPolicy(.prohibited)
            try "ok".write(toFile:Bundle.main.infoDictionary!["Receipt"] as! String,atomically:true,encoding:.utf8)
        ''')
        run(*compiler,work/'receipt.swift','-o',work/'receipt')
        for mode in ['valid','feed','archive','refuse']:
            exercise(mode,work,kit,args.service,public)


if __name__ == '__main__':
    main()
