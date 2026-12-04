#!/usr/bin/env python3
"""Encrypt/decrypt app source for the Cloudflare login Worker.
Key = D1 database jon-apps, table config, k='seal_key' (base64). Never commit the key or app-src/.
  seal:   python3 tools/seal.py seal   app-src/planner.html sealed/planner.bin KEYFILE
  unseal: python3 tools/seal.py unseal sealed/planner.bin app-src/planner.html KEYFILE
"""
import sys, os, base64
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
mode, src, dst, keyfile = sys.argv[1:5]
key = base64.b64decode(open(keyfile).read().strip())
data = open(src, 'rb').read()
if mode == 'seal':
    iv = os.urandom(12); out = iv + AESGCM(key).encrypt(iv, data, None)
else:
    out = AESGCM(key).decrypt(data[:12], data[12:], None)
open(dst, 'wb').write(out); print(mode, dst, len(out))
