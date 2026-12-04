; x87ext.asm — what a musl program computes in the x87's 64-bit significand (Linux's precision control),
; each result printed as a double in hex, one line each: musl's i386 round() trick (x + 2^63 - 2^63 rounds x
; to an integer only in extended precision: 2.5 -> 2, 3.5 -> 4, -2.5 -> -2), 2^62 + 1 through FILD and FISTP,
; a product kept in 80 bits before one rounding (1/3 * 3 - 1), and log, log10 and log2 as a C library makes
; them (FLDLN2, FLDLG2, FLD1, then FYL2X). Docker i386 (qemu, a floatx80 x87) prints the reference:
; tools/test.js compares MIRAGE's lines with it, on a machine with x87: 'exact' (all of them) and on
; the default one (the logarithms). Ruby's 2.5.round gave 1 and Float#to_s 0.1 + 0.2 as 0.29999999999998295.
;
;   nasm -f bin tools/linux/x87ext.asm -o X87EXT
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
        finit                                    ; precision control 64 bits, as Linux starts a process
        fld     qword [v25]                      ; round(2.5), musl's way
        fadd    qword [toint]
        fsub    qword [toint]
        call    emit
        fld     qword [v35]
        fadd    qword [toint]
        fsub    qword [toint]
        call    emit
        fld     qword [vm25]
        fadd    qword [toint]
        fsub    qword [toint]
        call    emit
        fild    qword [big]                      ; 2^62 + 1, kept whole in 64 bits
        fistp   qword [tmp]
        mov     eax, [tmp + 4]
        call    hex32
        mov     eax, [tmp]
        call    hex32
        mov     byte [edi], 10
        inc     edi
        fld1                                     ; 1/3 * 3 - 1 before one rounding
        fdiv    qword [three]
        fmul    qword [three]
        fsub    qword [one]
        call    emit
        fldln2                                   ; log(10)
        fld     qword [ten]
        fyl2x
        call    emit
        fldlg2                                   ; log10(0.001)
        fld     qword [milli]
        fyl2x
        call    emit
        fld1                                     ; log2(1024)
        fld     qword [k1024]
        fyl2x
        call    emit
        mov     edx, edi                         ; write(1, out, len)
        sub     edx, obuf
        mov     ecx, obuf
        mov     ebx, 1
        mov     eax, 4
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
emit:   fstp    qword [tmp]                      ; the double's 16 hex digits and a newline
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
v25:    dq      2.5
v35:    dq      3.5
vm25:   dq      -2.5
toint:  dq      9223372036854775808.0
big:    dq      0x4000000000000001
three:  dq      3.0
one:    dq      1.0
ten:    dq      10.0
milli:  dq      0.001
k1024:  dq      1024.0
filesz  equ     $ - $$
tmp     equ     $$ + 0x1000
memsz   equ     0x4000
