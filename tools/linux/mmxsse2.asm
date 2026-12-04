; mmxsse2.asm — the quadword instructions SSE2 added to the MMX registers (Pentium 4, 2000) on fixed
; operands, each result printed in hex, one line each: PADDQ, PSUBQ and PMULUDQ for every ordered pair of
; five quadwords (carries and borrows across the halves, the largest products), then from memory. Docker
; i386 (qemu) prints the reference: tools/test.js compares MIRAGE's lines with it. OpenSSL's bn-586
; multiplies with them once CPUID says SSE2 (Ruby's `require 'openssl'` stopped on PMULUDQ mm, mm: #UD).
;
;   nasm -f bin tools/linux/mmxsse2.asm -o MMXSSE2
        bits    32
        org     0x08048000
ehdr:   db      0x7f, 'ELF', 1, 1, 1, 0
        times 8 db 0
        dw      2, 3
        dd      1, _start, phdr - $$, 0, 0
        dw      ehsize, phsize, 1, 0, 0, 0
ehsize  equ     $ - ehdr
phdr:   dd      1, 0, $$, $$, filesz, memsz, 7, 0x1000
phsize  equ     $ - phdr
obuf    equ     $$ + 0x2000
_start: mov     edi, obuf
        movq    mm0, [va]
        movq    mm1, [va]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vb]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vc]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vd]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [ve]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [va]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vb]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vc]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vd]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [ve]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [va]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vb]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vc]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vd]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [ve]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [va]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vb]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vc]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vd]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [ve]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [va]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vb]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vc]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vd]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [ve]
        paddq   mm0, mm1
        call    emit
        movq    mm0, [va]
        paddq   mm0, [va]
        call    emit
        movq    mm0, [va]
        paddq   mm0, [vb]
        call    emit
        movq    mm0, [va]
        paddq   mm0, [vc]
        call    emit
        movq    mm0, [va]
        paddq   mm0, [vd]
        call    emit
        movq    mm0, [va]
        paddq   mm0, [ve]
        call    emit
        movq    mm0, [va]
        movq    mm1, [va]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vb]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vc]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vd]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [ve]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [va]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vb]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vc]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vd]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [ve]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [va]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vb]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vc]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vd]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [ve]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [va]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vb]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vc]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vd]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [ve]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [va]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vb]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vc]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vd]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [ve]
        psubq   mm0, mm1
        call    emit
        movq    mm0, [va]
        psubq   mm0, [va]
        call    emit
        movq    mm0, [va]
        psubq   mm0, [vb]
        call    emit
        movq    mm0, [va]
        psubq   mm0, [vc]
        call    emit
        movq    mm0, [va]
        psubq   mm0, [vd]
        call    emit
        movq    mm0, [va]
        psubq   mm0, [ve]
        call    emit
        movq    mm0, [va]
        movq    mm1, [va]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vb]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vc]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [vd]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [va]
        movq    mm1, [ve]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [va]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vb]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vc]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [vd]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vb]
        movq    mm1, [ve]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [va]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vb]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vc]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [vd]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vc]
        movq    mm1, [ve]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [va]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vb]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vc]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [vd]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [vd]
        movq    mm1, [ve]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [va]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vb]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vc]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [vd]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [ve]
        movq    mm1, [ve]
        pmuludq mm0, mm1
        call    emit
        movq    mm0, [va]
        pmuludq mm0, [va]
        call    emit
        movq    mm0, [va]
        pmuludq mm0, [vb]
        call    emit
        movq    mm0, [va]
        pmuludq mm0, [vc]
        call    emit
        movq    mm0, [va]
        pmuludq mm0, [vd]
        call    emit
        movq    mm0, [va]
        pmuludq mm0, [ve]
        call    emit
        emms
        mov     edx, edi                         ; write(1, out, len)
        sub     edx, obuf
        mov     ecx, obuf
        mov     ebx, 1
        mov     eax, 4
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
emit:   movq    [tmp], mm0                       ; 16 hex digits, high dword first, and a newline
        mov     eax, [tmp + 4]
        call    hex32
        mov     eax, [tmp]
        call    hex32
        mov     byte [edi], 10
        inc     edi
        ret
hex32:  mov     ecx, 8
.h:     rol     eax, 4
        mov     edx, eax
        and     edx, 15
        mov     dl, [hexd + edx]
        mov     [edi], dl
        inc     edi
        loop    .h
        ret
hexd:   db      '0123456789abcdef'
align 8
va:     dd      0xfffe0102, 0x80017fff
vb:     dd      0x80008000, 0x7f80ff01
vc:     dd      0xffffffff, 0x00000001
vd:     dd      0x00000001, 0xffffffff
ve:     dd      0xffffffff, 0xffffffff
filesz  equ     $ - $$
tmp     equ     $$ + 0x1000
memsz   equ     0x4000
