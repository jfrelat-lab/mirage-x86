; skipelse.asm — an if/else whose `else` ends with a jump over the `then`, after a short forward branch that
; closed: under paging the first branch stays a skip inside the block. The `jmp` ended the block inside the
; second skip, and the recompiler translated the whole block again with no skip at all, so the first branch,
; taken a quarter of the turns here (Anarch RE's SFG_pixelFunc: nearly every call), left by a side exit. Now
; the `else` leaves there, the block goes on with the `then`, and the first branch's target begins no block.
; 100 turns, each residue of ECX mod 4 25 times: 25 * (2 + 6 + 3 + 3) = 350, exits with 350 & 255 = 94.
;
;   nasm -f bin tools/linux/skipelse.asm -o SKIPELSE
        bits    32
        org     0x08048000
ehdr:   db      0x7f, 'ELF', 1, 1, 1, 0
        times 8 db 0
        dw      2, 3
        dd      1, _start, phdr - $$, 0, 0
        dw      ehsize, phsize, 1, 0, 0, 0
ehsize  equ     $ - ehdr
phdr:   dd      1, 0, $$, $$, filesz, filesz, 5, 0x1000
phsize  equ     $ - phdr

_start: mov     ecx, 100
        xor     ebx, ebx
.top:   mov     eax, ecx
        and     eax, 3
        jz      .a                              ; a skip that closes
        inc     ebx
.a:     cmp     eax, 1
        je      .b                              ; if (eax == 1) ebx += 5
        add     ebx, 2                          ; else ebx += 2
        jmp     .c
.b:     add     ebx, 5
.c:     dec     ecx
        jnz     .top
        mov     eax, 1
        int     0x80
filesz  equ     $ - $$
