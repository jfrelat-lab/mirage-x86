; vfork.asm — clone(CLONE_VM | CLONE_VFORK | SIGCHLD, stack), as musl's posix_spawn makes it (popen, system,
; PHP's exec and proc_open). Prints "vfk: " then a letter per check (Y holds, N does not), and exits 0.
;
;   A  the parent comes back from clone with the child's id, though the child ended with exit_group(7)
;   B  the child ran first, on the parent's memory: its mark is there when clone returns (CLONE_VFORK, CLONE_VM)
;   C  the child ran on the stack clone named
;   D  wait4: the child's id, its status 7
;
; MIRAGE took every CLONE_VM for a thread: the child's exit_group (or execve) ended the parent with it.
; Linux: "vfk: YYYY". Docker i386/debian on an arm64 Mac says "vfk: YNNY": its qemu-user makes CLONE_VFORK a fork.
;
;   nasm -f bin tools/linux/vfork.asm -o VFORK && chmod +x VFORK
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

_start: mov     eax, 120                        ; clone(VM | VFORK | SIGCHLD, stktop, 0, 0, 0)
        mov     ebx, 0x4111
        mov     ecx, stktop
        xor     edx, edx
        xor     esi, esi
        xor     edi, edi
        int     0x80
        test    eax, eax
        jz      child
        jl      .out
        mov     [pid], eax
        mov     byte [res], 'Y'                 ; A
        cmp     byte [mark], 1                  ; B
        jne     .c
        mov     byte [res + 1], 'Y'
.c:     cmp     dword [cesp], stktop            ; C
        jne     .d
        mov     byte [res + 2], 'Y'
.d:     mov     eax, 114                        ; wait4(pid, &st, 0, 0)
        mov     ebx, [pid]
        mov     ecx, st
        xor     edx, edx
        xor     esi, esi
        int     0x80
        cmp     eax, [pid]
        jne     .out
        cmp     dword [st], 0x700
        jne     .out
        mov     byte [res + 3], 'Y'
.out:   mov     eax, 4                          ; write(1, line, 10)
        mov     ebx, 1
        mov     ecx, line
        mov     edx, linelen
        int     0x80
        mov     eax, 1                          ; exit(0)
        xor     ebx, ebx
        int     0x80

child:  mov     [cesp], esp
        mov     byte [mark], 1
        mov     eax, 252                        ; exit_group(7)
        mov     ebx, 7
        int     0x80

line:   db      'vfk: '
res:    db      'NNNN', 10
linelen equ     $ - line
filesz  equ     $ - $$
pid:    dd      0
st:     dd      0
cesp:   dd      0
mark:   db      0
        align   16
        times 256 db 0
stktop:
memsz   equ     $ - $$
