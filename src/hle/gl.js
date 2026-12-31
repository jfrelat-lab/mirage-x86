// gl.js — libGL.so.1 (and libGLU.so.1) for MIRAGE-LINUX: the i386 entry points the Linux OpenGL intros
// call — OpenGL 1.x in immediate mode (Yellow Rose of Texas, 2003) and OpenGL 2.0's GLSL (the 1K intros
// of 2009: a fragment shader on a rectangle) — their arguments decoded from the caller's stack (the
// signatures of sdl12.js), what they point to read from guest memory (a shader's source, a uniform's
// name, pixels, vectors), and the call handed to a backend as JavaScript values.
//
// The backend is to be PRISM's src/env/gl.js (ROADMAP O9: one OpenGL for both projects, its WebGL2
// rasteriser in a page, its software one held to Mesa), with GLSL added there; today src/hle/trace.js,
// which records the calls for the tests and tools/linux/run.mjs.

// The GL entry points passed to the backend as they are: name, signature.
const PLAIN = `
glClear u; glClearColor ffff; glClearDepth d; glColor3f fff; glColor4f ffff; glColor3ub uuu; glColor4ub uuuu; glColor3d ddd;
glRecti iiii; glRects iiii; glRectf ffff; glRectd dddd; glBegin u; glEnd ; glVertex2f ff; glVertex3f fff; glVertex2i ii; glVertex3i iii; glVertex2d dd; glVertex3d ddd;
glTexCoord2f ff; glTexCoord1f f; glNormal3f fff; glMatrixMode u; glLoadIdentity ; glRotatef ffff; glRotated dddd; glTranslatef fff; glTranslated ddd; glScalef fff;
glFrustum dddddd; glOrtho dddddd; glViewport iiii; glEnable u; glDisable u; glBlendFunc uu; glLineWidth f; glPointSize f; glShadeModel u;
glDepthFunc u; glDepthMask u; glLogicOp u; glCullFace u; glFrontFace u; glPushMatrix ; glPopMatrix ; glFlush ; glFinish ; glHint uu; glPolygonMode uu;
glClearDepthf f; glDepthRangef ff; glReleaseShaderCompiler ; glGetShaderPrecisionFormat uupp; glShaderBinary ipupi;
glBindTexture uu; glTexParameteri uui; glTexParameterf uuf; glTexEnvi uui; glTexEnvf uuf; glAlphaFunc uf; glDepthRange dd;
glTexSubImage2D uiiiiiuup; glReadPixels iiiiuup; glGetTexImage uiuup;
glPushAttrib u; glPopAttrib ; glPushClientAttrib u; glPopClientAttrib ; glPolygonOffset ff; glClipPlane up;
glStencilMask u; glClearStencil i; glTexParameterfv uup; glBitmap iiffffp; glLineStipple iu;
glPolygonStipple p; glDrawPixels iiuup; glCopyPixels iiiiu; glPixelZoom ff; glTexImage1D uiiiiuup;
glMap1f uffiip; glMap1d uddiip; glMap2f uffiiffiip; glMap2d uddiiddiip; glMapGrid1f iff; glMapGrid1d idd;
glMapGrid2f iffiff; glMapGrid2d iddidd; glEvalCoord1f f; glEvalCoord1d d; glEvalCoord2f ff; glEvalCoord2d dd;
glEvalCoord1fv p; glEvalCoord1dv p; glEvalCoord2fv p; glEvalCoord2dv p; glEvalPoint1 i; glEvalPoint2 ii;
glEvalMesh1 uii; glEvalMesh2 uiiii; glRectfv pp; glRectiv pp; glRectsv pp; glRectdv pp; glLightf uuf;
glMaterialf uuf; glColorMaterial uu; glPixelStorei ui; glTexGeni uui; glTexGenfv uup;
glGetTexLevelParameteriv uiup; glLightModelf uf; glLightModeli ui; glIsTexture u; glTexEnvfv uup;
glTexSubImage3D uiiiiiiiuup; glScissor iiii; glArrayElement i; glLockArraysEXT ii; glUnlockArraysEXT ;
glIsEnabled u; glGetMaterialfv uup; glGenBuffersARB ip; glBindBufferARB uu; glBufferDataARB uipu;
glBufferSubDataARB uiip; glDeleteBuffersARB ip; glIsBufferARB u; glActiveTextureARB u;
glClientActiveTextureARB u; glPointParameterfARB uf; glPointParameterfvARB up; glDeleteTextures ip;
glRenderMode u; glSelectBuffer ip; glFeedbackBuffer iup; glInitNames ; glLoadName u; glPushName u;
glPopName ; glPassThrough f; glDeleteLists ui; glCopyTexSubImage2D uiiiiiii; glCopyTexImage2D uuiiiiii; glActiveTexture u;
glCreateShader u; glCompileShader u; glCreateProgram ; glAttachShader uu; glLinkProgram u; glUseProgram u; glDeleteShader u; glDeleteProgram u;
glDetachShader uu; glValidateProgram u; glIsProgram u; glIsShader u; glGetAttribLocation up; glBindAttribLocation uup;
glEnableVertexAttribArray u; glDisableVertexAttribArray u; glVertexAttribPointer uiuuip;
glGenBuffers ip; glBindBuffer uu; glBufferData uipu; glBufferSubData uiip; glDeleteBuffers ip; glIsBuffer u;
glUniform1f if; glUniform2f iff; glUniform3f ifff; glUniform4f iffff; glUniform1i ii; glUniform2i iii;
glCreateShaderObjectARB u; glCompileShaderARB u; glCreateProgramObjectARB ; glAttachObjectARB uu; glLinkProgramARB u; glUseProgramObjectARB u;
glUniform1fARB if; glUniform2fARB iff; glUniform3fARB ifff; glUniform4fARB iffff; glUniform1iARB ii;
glBindFramebuffer uu; glFramebufferTexture2D uuuui; glCheckFramebufferStatus u; glBindRenderbuffer uu; glRenderbufferStorage uuii;
glFramebufferRenderbuffer uuuu; glGenerateMipmap u; glBlitFramebuffer iiiiiiiiuu; glIsFramebuffer u; glIsRenderbuffer u;
glBindFramebufferEXT uu; glFramebufferTexture2DEXT uuuui; glCheckFramebufferStatusEXT u; glBindRenderbufferEXT uu; glRenderbufferStorageEXT uuii;
glFramebufferRenderbufferEXT uuuu; glGenerateMipmapEXT u; glBlitFramebufferEXT iiiiiiiiuu; glIsFramebufferEXT u; glIsRenderbufferEXT u;
glScaled ddd; glIsList u; glFogi ui; glFogf uf; glAccum uf; glClearAccum ffff; glStencilFunc uiu; glStencilOp uuu; glColorMask uuuu; glDrawBuffer u; glReadBuffer u; glCallList u; glEndList ; glNewList uu;
glGetTexLevelParameterfv uiup; glPrioritizeTextures ipp; glTexGenf uuf;
glBlendFuncSeparate uuuu; glBlendEquation u; glBlendEquationSeparate uu; glGetTexParameteriv uup; glGetTexParameterfv uup; glGetShaderSource uipp;
`;

/** The vectors some entry points take by pointer: their length in floats (or doubles, `d`). */
const VECTORS = { glVertex2fv: 2, glVertex3fv: 3, glNormal3fv: 3, glTexCoord2fv: 2, glMultMatrixf: 16, glLoadMatrixf: 16,
  glMultMatrixd: -16, glLoadMatrixd: -16 };

export function gl() {
  const fns = {};
  for (const line of PLAIN.split(';')) {
    const [name, sig = ''] = line.trim().split(/\s+/);
    if (name) fns[name] = [sig, (x, ...a) => x.backend.gl(name, a)];
  }
  for (const [name, n] of Object.entries(VECTORS)) fns[name] = ['p', (x, p) => x.backend.gl(name, [n > 0 ? x.floats(p, n) : x.doubles(p, -n)])];
  // Every other immediate-mode spelling (glVertex{2,3,4}, glTexCoord{1..4}, glNormal3, glColor{3,4},
  // glMultiTexCoord{1..4} with and without ARB, each type, scalar and v): PRISM's gl.js reads a v form's
  // pointer itself; a recorder gets the arguments as they come. Paradistance (Titan, 2009) calls
  // glTexCoord3iv.
  const SIG = { b: 'i', s: 'i', i: 'i', f: 'f', d: 'd', ub: 'u', us: 'u', ui: 'u' };
  const imm = (name, n, types) => { for (const t of types) {
    if (!fns[`${name}${n}${t}`]) fns[`${name}${n}${t}`] = [SIG[t].repeat(n), (x, ...a) => x.backend.gl(`${name}${n}${t}`, a)];
    if (!fns[`${name}${n}${t}v`]) fns[`${name}${n}${t}v`] = ['p', (x, ...a) => x.backend.gl(`${name}${n}${t}v`, a)];
  } };
  for (const n of [2, 3, 4]) imm('glVertex', n, ['s', 'i', 'f', 'd']);
  for (const n of [1, 2, 3, 4]) imm('glTexCoord', n, ['s', 'i', 'f', 'd']);
  imm('glNormal', 3, ['b', 's', 'i', 'f', 'd']);
  // The raster position (D-Four, Cat 2010, places its text with glRasterPos2f).
  for (const n of [2, 3, 4]) imm('glRasterPos', n, ['s', 'i', 'f', 'd']);
  for (const n of [1, 2, 3, 4]) for (const t of ['s', 'i', 'f', 'd']) for (const arb of ['', 'ARB']) {
    const nm = `glMultiTexCoord${n}${t}${arb}`;
    if (!fns[nm]) fns[nm] = ['u' + SIG[t].repeat(n), (x, ...a) => x.backend.gl(nm, a)];
    if (!fns[`glMultiTexCoord${n}${t}v${arb}`]) fns[`glMultiTexCoord${n}${t}v${arb}`] = ['up', (x, ...a) => x.backend.gl(`glMultiTexCoord${n}${t}v${arb}`, a)];
  }
  if (!fns.glClientActiveTexture) fns.glClientActiveTexture = ['u', (x, ...a) => x.backend.gl('glClientActiveTexture', a)];
  // Uniforms by vector and matrix, and the ARB integer forms (kindernoiser, Rgba 2007, asks for
  // glUniform4fv and leaves when it is not there): PRISM reads the vectors through the pointer.
  const put = (name, sig) => { if (!fns[name]) fns[name] = [sig, (x, ...a) => x.backend.gl(name, a)]; };
  for (const arb of ['', 'ARB']) {
    for (const n of [1, 2, 3, 4]) { put(`glUniform${n}fv${arb}`, 'iip'); put(`glUniform${n}iv${arb}`, 'iip'); put(`glUniform${n}i${arb}`, 'i'.repeat(n + 1)); put(`glUniform${n}f${arb}`, 'i' + 'f'.repeat(n)); }
  }
  // A constant attribute where its array is off, and ETC1/ETC2 images (Cut the Rope, GLES 2): PRISM reads them through the pointer.
  for (const arb of ['', 'ARB']) for (const n of [1, 2, 3, 4]) { put(`glVertexAttrib${n}f${arb}`, 'u' + 'f'.repeat(n)); put(`glVertexAttrib${n}fv${arb}`, 'up'); }
  put('glCompressedTexImage2D', 'uiuiiiip'); put('glCompressedTexSubImage2D', 'uiiiiiuip');
  put('glUniformMatrix3fv', 'iiup'); put('glUniformMatrix4fv', 'iiup'); put('glUniformMatrix4fvARB', 'iiup');
  // OpenGL ES 2.0's two-sided stencil and its queries (Unity asks libGLESv2.so for each): PRISM answers through the pointers.
  put('glUniformMatrix2fv', 'iiup'); put('glStencilFuncSeparate', 'uuiu'); put('glStencilOpSeparate', 'uuuu'); put('glStencilMaskSeparate', 'uu');
  put('glGetUniformfv', 'uip'); put('glGetUniformiv', 'uip'); put('glGetVertexAttribfv', 'uup'); put('glGetVertexAttribiv', 'uup'); put('glGetVertexAttribPointerv', 'uup');
  put('glGetFramebufferAttachmentParameteriv', 'uuup');
  put('glGetIntegerv', 'up');
  put('glListBase', 'u'); put('glCallLists', 'iup'); put('glGetFloatv', 'up'); put('glGetDoublev', 'up'); put('glGetBooleanv', 'up');
  // Vertex arrays (D-Four): PRISM reads the arrays at the draw.
  put('glEnableClientState', 'u'); put('glDisableClientState', 'u'); put('glVertexPointer', 'iuip'); put('glColorPointer', 'iuip');
  put('glTexCoordPointer', 'iuip'); put('glNormalPointer', 'uip'); put('glDrawArrays', 'uii'); put('glDrawElements', 'uiup');
  // glGetString: a recorder's answer is a driver's of the time; PRISM's gl.js answers its own.
  const strs = new Map();
  fns.glGetString = ['u', (x, name) => {
    const s0 = { 0x1f00: 'PRISM', 0x1f01: 'PRISM', 0x1f02: '2.1', 0x1f03: '' }[name];
    if (s0 === undefined) return 0;
    if (!strs.has(name)) { const p = x.alloc(s0.length + 1); x.write(p, new TextEncoder().encode(s0 + '\0')); strs.set(name, p); }
    return strs.get(name);
  }];
  // glColor{3,4}{b,ub,s,us,i,ui,f,d}v: the components read from memory, then as glColor3ub and the rest.
  // Metatunnel (2009) hands glColor4ubv the address of its tick count: its shader reads the time back
  // from gl_Color.
  const READ = { b: (x, p) => (x.r8(p) << 24) >> 24, ub: (x, p) => x.r8(p), s: (x, p) => (x.r16(p) << 16) >> 16, us: (x, p) => x.r16(p),
    i: (x, p) => x.r32(p) | 0, ui: (x, p) => x.r32(p), f: (x, p) => x.f32(p), d: (x, p) => x.f64(p) };
  const STEP = { b: 1, ub: 1, s: 2, us: 2, i: 4, ui: 4, f: 4, d: 8 };
  for (const n of [3, 4]) for (const t of Object.keys(READ)) {
    fns[`glColor${n}${t}v`] = ['p', (x, p) => x.backend.gl(`glColor${n}${t}`, Array.from({ length: n }, (_, k) => READ[t](x, p + STEP[t] * k)))];
    if (!fns[`glColor${n}${t}`]) fns[`glColor${n}${t}`] = [(t === 'd' ? 'd' : t === 'f' ? 'f' : t.startsWith('u') ? 'u' : 'i').repeat(n), (x, ...a) => x.backend.gl(`glColor${n}${t}`, a)];
  }
  // glLight*v / glMaterial*v / glFogfv: a vector of up to four floats after two enums
  for (const name of ['glLightfv', 'glMaterialfv', 'glLightModelfv']) fns[name] = [name === 'glLightModelfv' ? 'up' : 'uup', (x, ...a) => {
    const p = a.pop(); return x.backend.gl(name, [...a, x.floats(p, 4)]);
  }];
  fns.glFogfv = ['up', (x, pname, p) => x.backend.gl('glFogfv', [pname, x.floats(p, 4)])];
  // glShaderSource(shader, count, strings, lengths): the source, joined. The strings are pointers of the
  // program's width -- 8 bytes for a 64-bit Windows one (x.abi.slot), its pointers below 4 GB; the lengths GLints.
  const source = (x, sh, count, strings, lengths) => {
    let s = '';
    const w = (x.abi && x.abi.slot) || 4;
    for (let i = 0; i < count; i++) {
      const p = x.r32(strings + w * i), len = lengths ? x.r32(lengths + 4 * i) | 0 : -1;
      s += len >= 0 ? x.strN(p, len) : x.str(p);
    }
    return x.backend.gl('glShaderSource', [sh, s]);
  };
  fns.glShaderSource = ['uipp', source];
  fns.glShaderSourceARB = ['uipp', source];
  // glCreateShaderProgramv(type, count, strings) (GL 4.1, Waillee 2017): PRISM makes the program from
  // the strings; a recorder gets the source as glShaderSource gives it, and no program.
  fns.glCreateShaderProgramv = ['uip', (x, type, count, strings) => { source(x, 0, count, strings, 0); return 0; }];
  fns.glGetUniformLocation = ['up', (x, prog, name) => x.backend.gl('glGetUniformLocation', [prog, x.str(name)])];
  fns.glGetUniformLocationARB = ['up', (x, prog, name) => x.backend.gl('glGetUniformLocation', [prog, x.str(name)])];
  // The queries a careful intro makes: compiled, linked — always, here; an empty log.
  fns.glGetShaderiv = ['uup', (x, o, pname, p) => { x.w32(p, 1); return 0; }];
  fns.glGetProgramiv = ['uup', (x, o, pname, p) => { x.w32(p, 1); return 0; }];
  fns.glGetObjectParameterivARB = ['uup', (x, o, pname, p) => { x.w32(p, 1); return 0; }];
  fns.glGetShaderInfoLog = ['uipp', (x, o, max, len, log) => { if (len) x.w32(len, 0); if (log && max) x.w8(log, 0); return 0; }];
  fns.glGetProgramInfoLog = fns.glGetShaderInfoLog;
  fns.glGetInfoLogARB = fns.glGetShaderInfoLog;
  fns.glGetError = ['', () => 0];
  fns.glGenTextures = ['ip', (x, n, p) => { for (let i = 0; i < n; i++) x.w32(p + 4 * i, x.backend.gl('glGenTexture', [])); return 0; }];
  fns.glGenLists = ['i', (x, n) => x.backend.gl('glGenLists', [n])];
  // Framebuffer objects (GL 3.0, ARB_ and EXT_framebuffer_object, Hartverdrahtet's render to texture):
  // names made as glGenTextures makes them; a recorder says every framebuffer is complete.
  let fbNames = 0;
  for (const k of ['Framebuffers', 'Renderbuffers']) for (const ext of ['', 'EXT']) {
    fns[`glGen${k}${ext}`] = ['ip', (x, n, p) => { for (let i = 0; i < n; i++) x.w32(p + 4 * i, ++fbNames); return 0; }];
    fns[`glDelete${k}${ext}`] = ['ip', () => 0];
  }
  for (const ext of ['', 'EXT']) fns[`glCheckFramebufferStatus${ext}`] = ['u', () => 0x8cd5];   // GL_FRAMEBUFFER_COMPLETE
  // glTexImage2D/3D: the pixels read as the format and type say (RGBA/RGB/LUMINANCE, bytes or floats)
  const texBytes = (fmt, type, w, h, d) => {
    const comps = { 0x1908: 4, 0x1907: 3, 0x1909: 1, 0x190a: 2, 0x1903: 1, 0x1906: 1 }[fmt] || 4;
    const size = type === 0x1406 ? 4 : type === 0x1403 || type === 0x1402 ? 2 : 1;
    return w * h * (d || 1) * comps * size;
  };
  fns.glTexImage2D = ['uiiiiiuup', (x, target, level, ifmt, w, h, border, fmt, type, p) =>
    x.backend.gl('glTexImage2D', [target, level, ifmt, w, h, border, fmt, type, p ? x.bytes(p, texBytes(fmt, type, w, h)) : null])];
  fns.glTexImage3D = ['uiiiiiiuup', (x, target, level, ifmt, w, h, d, border, fmt, type, p) =>
    x.backend.gl('glTexImage3D', [target, level, ifmt, w, h, d, border, fmt, type, p ? x.bytes(p, texBytes(fmt, type, w, h, d)) : null])];
  // Extensions by name: a pointer to the entry point the program asks for, when we have it.
  const proc = (x, name) => x.entry(x.str(name));
  // The current context and drawable: SDL's window, always (PLIB's ssgInit checks there is one).
  fns.glXGetCurrentContext = ['', () => 1];
  fns.glXGetCurrentDrawable = ['', () => 1];
  // GLee and GLEW, SDL's window underneath, ask which GLX there is: 1.4, no extension of it. The Display is a zeroed
  // structure, not a number: GLee reads its default screen out of it (Xlib's DefaultScreen is a macro).
  let display = 0, none = 0;
  fns.glXGetCurrentDisplay = ['', (x) => (display ||= x.alloc(256))];
  fns.glXQueryExtensionsString = ['pi', (x) => (none ||= x.alloc(4))];
  fns.glXGetClientString = ['pi', (x) => (none ||= x.alloc(4))];
  fns.glXQueryVersion = ['ppp', (x, d, major, minor) => { if (major) x.w32(major, 1); if (minor) x.w32(minor, 4); return 1; }];
  fns.glXGetProcAddressARB = ['p', proc];
  fns.glXGetProcAddress = ['p', proc];
  return { soname: 'libGL.so.1', links: ['libGL.so'], fns };
}

export function glu() {
  return { soname: 'libGLU.so.1', links: ['libGLU.so'], fns: {
    gluPerspective: ['dddd', (x, ...a) => x.backend.gl('gluPerspective', a)],
    gluLookAt: ['ddddddddd', (x, ...a) => x.backend.gl('gluLookAt', a)],
    gluOrtho2D: ['dddd', (x, ...a) => x.backend.gl('glOrtho', [...a, -1, 1])],
    // Mipmaps and scaling of the program's pixels (pointers into its memory, read and written by PRISM's glu.js).
    gluBuild2DMipmaps: ['uiiiuup', (x, ...a) => x.backend.gl('gluBuild2DMipmaps', a)],
    gluScaleImage: ['uiiupiiup', (x, ...a) => x.backend.gl('gluScaleImage', a)],
    // Quadrics (SuperTuxKart's shadows and particles): PRISM's handles, as the program's pointers.
    gluNewQuadric: ['', (x) => x.backend.gl('gluNewQuadric', []) || 1],
    gluDeleteQuadric: ['p', (x, ...a) => x.backend.gl('gluDeleteQuadric', a)],
    gluQuadricNormals: ['pu', (x, ...a) => x.backend.gl('gluQuadricNormals', a)],
    gluQuadricDrawStyle: ['pu', (x, ...a) => x.backend.gl('gluQuadricDrawStyle', a)],
    gluQuadricTexture: ['pi', (x, ...a) => x.backend.gl('gluQuadricTexture', a)],
    gluCylinder: ['pdddii', (x, ...a) => x.backend.gl('gluCylinder', a)],
    gluSphere: ['pdii', (x, ...a) => x.backend.gl('gluSphere', a)],
    gluDisk: ['pddii', (x, ...a) => x.backend.gl('gluDisk', a)],
    // Blender 2.49's: the 3D view's picking and projections, its circles and its error messages.
    gluPartialDisk: ['pddiidd', (x, ...a) => x.backend.gl('gluPartialDisk', a)],
    gluQuadricOrientation: ['pu', (x, ...a) => x.backend.gl('gluQuadricOrientation', a)],
    gluPickMatrix: ['ddddp', (x, ...a) => x.backend.gl('gluPickMatrix', a)],
    gluProject: ['dddpppppp', (x, ...a) => x.backend.gl('gluProject', a)],
    gluUnProject: ['dddpppppp', (x, ...a) => x.backend.gl('gluUnProject', a)],
    gluErrorString: ['u', (x, ...a) => x.backend.gl('gluErrorString', a)],
  } };
}

/**
 * libglut.so.3, as far as a program that draws with SDL uses it: glutInit, and GLUT 3.7's solid shapes
 * (glut_shapes.c) -- the sphere and the cone as GLU quadrics, the cube as six quads. SuperTuxKart 0.6
 * links freeglut for these alone.
 */
export const GLUT_BOX = { n: [[-1, 0, 0], [0, 1, 0], [1, 0, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  faces: [[0, 1, 2, 3], [3, 2, 6, 7], [7, 6, 5, 4], [4, 5, 1, 0], [5, 6, 2, 1], [7, 4, 0, 3]],
  v: (s) => [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]].map((c) => c.map((k) => k * s / 2)) };
export function glutShapes(call) {
  let quad = 0;
  const q = (x) => quad || (quad = call(x, 'gluNewQuadric', []) || 1);
  const solid = (x, draw) => { const Q = q(x); call(x, 'gluQuadricDrawStyle', [Q, 100012]); call(x, 'gluQuadricNormals', [Q, 100000]); draw(Q); return 0; };
  return {
    glutInit: ['pp', () => 0],
    glutSolidSphere: ['dii', (x, r, slices, stacks) => solid(x, (Q) => call(x, 'gluSphere', [Q, r, slices, stacks]))],
    glutSolidCone: ['ddii', (x, base, height, slices, stacks) => solid(x, (Q) => call(x, 'gluCylinder', [Q, base, 0, height, slices, stacks]))],
    glutSolidCube: ['d', (x, size) => {
      const v = GLUT_BOX.v(size);
      for (let i = 5; i >= 0; i--) {
        call(x, 'glBegin', [7]); call(x, 'glNormal3f', GLUT_BOX.n[i]);
        for (const k of GLUT_BOX.faces[i]) call(x, 'glVertex3f', v[k].map(Math.fround));
        call(x, 'glEnd', []);
      }
      return 0;
    }],
  };
}
/** libglut.so.3 on a backend's gl(name, args) (a recorder's); PRISM's is made in prism-gl.js on its rt. */
export function glut(call = (x, n, a) => x.backend.gl(n, a)) {
  return { soname: 'libglut.so.3', links: ['libglut.so'], fns: glutShapes(call) };
}
