; ioperm2.asm — a process's I/O permission bitmap is its own: a child opens port 81h with ioperm(2) and
; ends; its parent, back from waitpid, has the port closed still, and its OUT is #GP: SIGSEGV, 139 to
; the shell. Status 5 if the child's bitmap were left in the TSS. (Linux semantics; no oracle run, as ioperm.asm.)
;
;   nasm -f bin tools/linux/ioperm2.asm -o IOPERM2 && chmod +x IOPERM2
        bits    32
        org     0x08048000
ehdr:   db      0x7f, 'ELF', 1, 1, 1, 0         ; ELFCLASS32, little-endian, version 1, SysV
        times 8 db 0
        dw      2                               ; ET_EXEC
        dw      3                               ; EM_386
        dd      1
        dd      _start
        dd      phdr - $$
        dd      0                               ; no section headers
        dd      0
        dw      ehsize, phsize, 1, 0, 0, 0
ehsize  equ     $ - ehdr
phdr:   dd      1                               ; PT_LOAD
        dd      0, $$, $$                       ; offset, vaddr, paddr
        dd      filesz, filesz
        dd      5                               ; R+X
        dd      0x1000
phsize  equ     $ - phdr

_start: mov     eax, 2                          ; fork()
        int     0x80
        test    eax, eax
        jnz     parent
        mov     eax, 101                        ; the child: ioperm(0x81, 1, 1)
        mov     ebx, 0x81
        mov     ecx, 1
        mov     edx, 1
        int     0x80
        mov     al, 0x5a
        out     0x81, al
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
parent: mov     ebx, eax                        ; waitpid(child, 0, 0)
        mov     eax, 7
        xor     ecx, ecx
        xor     edx, edx
        int     0x80
        mov     al, 0x5a
        out     0x81, al
        mov     eax, 1
        mov     ebx, 5
        int     0x80
filesz  equ     $ - $$
