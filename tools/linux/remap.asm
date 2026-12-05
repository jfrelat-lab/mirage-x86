; remap.asm — a page unmapped and mapped again at the same address is a new page: mmap an anonymous page,
; write 7Fh to it and read it (through the software TLB's fast path), munmap it, mmap another page (it
; takes the frame just freed) and write 33h there, mmap MAP_FIXED at the first address and read it: 0, the
; fresh page's, not 33h through a stale entry; write 55h and read it; mprotect it PROT_READ, then
; PROT_READ|PROT_WRITE, write 66h and read it. Prints "7f 33 00 55 66". The kernel forgets such pages one by
; one (INVLPG) rather than by a CR3 load since a `ruby -e 1` made 845 of those (src/linux.js flushPages);
; Docker i386 prints the same.
;
;   nasm -f bin tools/linux/remap.asm -o REMAP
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
_start: xor     ebx, ebx                         ; mmap2(0, 4096, RW, PRIVATE|ANON, -1, 0)
        call    map
        mov     esi, eax
        mov     byte [esi], 0x7f
        call    show                             ; 7f
        mov     eax, 91                          ; munmap(page, 4096)
        mov     ebx, esi
        mov     ecx, 4096
        int     0x80
        push    esi
        xor     ebx, ebx                         ; another page, on the frame just freed: 33h in it
        call    map
        mov     esi, eax
        mov     byte [esi], 0x33
        call    show                             ; 33
        pop     esi
        mov     ebx, esi                         ; mmap2(page, 4096, RW, PRIVATE|ANON|FIXED, -1, 0)
        call    map
        mov     esi, eax
        call    show                             ; 00, not 33: a stale entry pointed at that frame
        mov     byte [esi], 0x55
        call    show                             ; 55
        mov     eax, 125                         ; mprotect(page, 4096, PROT_READ)
        mov     ebx, esi
        mov     ecx, 4096
        mov     edx, 1
        int     0x80
        mov     eax, 125                         ; mprotect(page, 4096, PROT_READ|PROT_WRITE)
        mov     ebx, esi
        mov     ecx, 4096
        mov     edx, 3
        int     0x80
        mov     byte [esi], 0x66
        call    show                             ; 66
        mov     byte [obuf + 14], 10
        mov     eax, 4                           ; write(1, obuf, 15)
        mov     ebx, 1
        mov     ecx, obuf
        mov     edx, 15
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
map:    mov     eax, 192                         ; ebx: the address, MAP_FIXED when it is not 0
        mov     ecx, 4096
        mov     edx, 3
        mov     esi, 0x22
        test    ebx, ebx
        jz      .go
        or      esi, 0x10
.go:    mov     edi, -1
        push    ebp
        xor     ebp, ebp
        int     0x80
        pop     ebp
        ret
show:   movzx   eax, byte [esi]                  ; two hex digits and a space at obuf + 3 * n
        mov     edi, [n]
        lea     edi, [obuf + edi * 2 + edi]
        mov     ecx, eax
        shr     eax, 4
        mov     al, [hex + eax]
        mov     [edi], al
        and     ecx, 15
        mov     cl, [hex + ecx]
        mov     [edi + 1], cl
        mov     byte [edi + 2], ' '
        inc     dword [n]
        ret
hex:    db      '0123456789abcdef'
n:      dd      0
filesz  equ     $ - $$
obuf    equ     $$ + 0x1000
memsz   equ     0x2000
