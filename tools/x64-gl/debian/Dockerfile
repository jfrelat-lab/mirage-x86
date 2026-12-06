# The oracle and the measuring side of tools/x64-gl: Debian's Xlib headers for both widths (xlayout.c) and Mesa's
# software renderer under Xvfb (llvmpipe), on which the test programs draw the frames MIRAGE's are compared with.
FROM --platform=linux/amd64 debian:bookworm-slim
RUN dpkg --add-architecture i386 && apt-get update && apt-get install -y --no-install-recommends \
      gcc gcc-multilib libc6-dev libx11-dev libgl-dev libx11-dev:i386 libgl-dev:i386 xvfb xauth libgl1-mesa-dri libglx-mesa0 xz-utils libstdc++6 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /w
