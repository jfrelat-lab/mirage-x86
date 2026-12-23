; sse2int.asm -- the SSE2 instructions a vectorising compiler emits beyond the basic ones: the saturated and
; multiplying byte and word operations on XMM (NumPy's histogram stopped on PACKSSWB), CVTPD2DQ, the moves between
; MMX and XMM, MOVNTI and MASKMOVDQU. Each result goes to standard output, 16 bytes each, for both operand pairs,
; from a memory operand and from a register.
;   nasm -f bin tools/linux/sse2int.asm -o sse2int
;   docker run --rm --platform linux/386 -v $PWD:/w i386/debian /w/sse2int | md5sum
bits 32
org 0x08048000
ehdr: db 0x7f, "ELF", 1, 1, 1
  times 9 db 0
  dw 2, 3
  dd 1, start, phdr - $$, 0, 0
  dw 52, 32, 1, 0, 0, 0
phdr: dd 1, 0, $$, $$, fend - $$, fend - $$ + 8192, 7, 0x1000
%macro OP 1
  movdqu xmm0, [esi]
  %1 xmm0, [esi+16]
  movdqu [edi], xmm0
  movdqu xmm0, [esi]
  movdqu xmm5, [esi+16]
  %1 xmm0, xmm5
  movdqu [edi+16], xmm0
  add edi, 32
%endmacro
start:
  mov edi, out
  mov esi, pairs
.pair:
  OP packsswb
  OP psubusb
  OP psubusw
  OP paddusb
  OP paddusw
  OP pavgw
  OP pmulhuw
  OP pmulhw
  OP psubsb
  OP psubsw
  OP pminsw
  OP paddsb
  OP paddsw
  OP pmaxsw
  OP pmaddwd
  OP psadbw
  add esi, 32
  cmp esi, pairsend
  jb .pair
  cvtpd2dq xmm1, [dbl]
  movdqu [edi], xmm1
  cvtpd2dq xmm1, [dbl+16]
  movdqu [edi+16], xmm1
  add edi, 32
  cvtpd2pi mm1, [dbl]
  cvttpd2pi mm2, [dbl]
  movq2dq xmm2, mm1
  movdqu [edi], xmm2
  movdqa xmm3, [pairs]
  movdq2q mm3, xmm3
  movq [edi+16], mm3
  movq [edi+24], mm2
  add edi, 32
  cvtpi2pd xmm4, mm1
  movdqu [edi], xmm4
  cvtpi2pd xmm4, [pairs]
  movdqu [edi+16], xmm4
  add edi, 32
  mov eax, 0x12345678
  movnti [edi], eax
  add edi, 16
  movdqa xmm1, [pairs]
  movdqa xmm2, [pairs+16]
  maskmovdqu xmm1, xmm2
  add edi, 16
  movq mm4, [pairs+8]
  maskmovq mm3, mm4
  emms
  add edi, 16
  mov edx, edi
  sub edx, out
  mov ecx, out
  mov ebx, 1
  mov eax, 4
  int 0x80
  mov eax, 1
  xor ebx, ebx
  int 0x80
align 16
pairs: dw 0x7fff, 0x8000, 0x007f, 0x0080, 0xff80, 0xff7f, 0x1234, 0xfedc
  dw 0x8000, 0x8000, 0x0001, 0xffff, 0x7f80, 0x80ff, 0x4321, 0x0fed
  dw 0x8000, 0x8000, 0x8000, 0x8000, 0x7fff, 0x7fff, 0xffff, 0x0000
  dw 0x8000, 0x8000, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0xffff, 0x0001
pairsend:
dbl: dq 2.5, -3.5, 1.0e10, -0.5
fend:
absolute fend
out:
