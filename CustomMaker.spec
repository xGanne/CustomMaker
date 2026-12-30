# -*- mode: python ; coding: utf-8 -*-
# Spec canônico do build. Gerar o exe com:  pyinstaller CustomMaker.spec
#
# Não embutir o .env aqui — ele contém segredos e o app o lê de
# %LOCALAPPDATA%/CustomMaker em runtime (ver src/utils/resource_loader.py).

a = Analysis(
    ['main.py'],
    pathex=[],
    binaries=[],
    datas=[('assets', 'assets')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
# catálogo com centenas de APIs do Google que vem com a biblioteca da IA: ela baixa
# da internet a descrição da única que usa, então o catálogo só pesaria no exe
a.datas = [d for d in a.datas if 'discovery_cache' not in d[0].replace('\\', '/').split('/')]
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='CustomMaker',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
