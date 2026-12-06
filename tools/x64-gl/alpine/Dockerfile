# The test programs of tools/x64-gl as MIRAGE runs them: musl, dynamic, linked against Alpine's libX11 and libGL
# (whose sonames MIRAGE's own libraries take at run time). Built for x86-64 and, with --platform linux/386, i386.
FROM alpine:latest
RUN apk add --no-cache gcc musl-dev libx11-dev mesa-dev
WORKDIR /w
