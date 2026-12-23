#!/bin/sh
# openssl.sh -- OpenSSL's sources made ready for PRISM: configured for a 32-bit Linux in generic C, its generated headers
# and files written. target.mjs then compiles the files openssl.json lists: those of libssl and libcrypto that a link of
# CPython's _ssl.c takes, by gcc's own map.
#
#   sh tools/python-corpus/openssl.sh <openssl-3.5.9> <corpus>/openssl
#
# In Docker with no network, in an i386 image with gcc, make and Perl's modules: $IMAGE.
# The sources: https://github.com/openssl/openssl/releases/download/openssl-3.5.9/openssl-3.5.9.tar.gz
#   sha256 603f5602e2eef00d77fbd429d34dcd5822bb301757a1bc9cdb24c670f1eb859a
set -e
[ -n "$2" ] || { echo "usage: sh tools/python-corpus/openssl.sh <openssl-3.5.9> <out>" >&2; exit 2; }
mkdir -p "$2"
docker run --rm --network none --pull never -v "$(cd "$1" && pwd)":/src:ro -v "$(cd "$2" && pwd)":/out "${IMAGE:-prism-oracle:latest}" sh -ec '
  mkdir /t; cp -r /src/. /t; cd /t
  for d in test fuzz doc; do mkdir -p $d; : > $d/build.info; done
  ./Configure linux-x86 no-asm no-shared no-module no-dso no-engine no-async no-tests no-apps no-docs no-legacy no-quic \
    no-comp no-ssl3 no-srp no-cms no-ts no-idea no-md4 no-mdc2 no-rc2 no-rc4 no-rc5 no-seed no-bf no-cast no-camellia \
    no-aria no-sm2 no-sm3 no-sm4 no-whirlpool no-gost no-ml-dsa no-slh-dsa no-secure-memory no-afalgeng no-ktls \
    no-ui-console --openssldir=/etc/ssl > /tmp/log
  make -j4 build_generated >> /tmp/log 2>&1 || { tail -20 /tmp/log; exit 1; }
  for d in dsa ec ecx rsa wrap; do make providers/common/der/der_${d}_gen.c >> /tmp/log 2>&1; done
  tar cf - crypto include providers ssl | tar xf - -C /out'
