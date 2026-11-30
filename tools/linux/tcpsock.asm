; tcpsock.asm — TCP on the loopback between two processes, as a server and its client use it:
; socket(AF_INET), bind 127.0.0.1:8080, listen; a second bind to the same port is refused; fork; the
; child connects, writes "hi" and exits; the parent accepts (the client's address: AF_INET, 127.x),
; reads "hi", then the end once the child is gone. Through socketcall (102).
; Exit status: 1 "hi", 2 the end, 4 the client's address, 8 EADDRINUSE -- 15.
;
;   nasm -f bin tools/linux/tcpsock.asm -o TCPSOCK && chmod +x TCPSOCK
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
%macro NET 1                                    ; socketcall(%1, args)
        mov     eax, 102
        mov     ebx, %1
        mov     ecx, args
        int     0x80
%endmacro
_start: xor     edi, edi
        mov     dword [args], 2                 ; socket(AF_INET, SOCK_STREAM, 0)
        mov     dword [args + 4], 1
        mov     dword [args + 8], 0
        NET     1
        mov     [sfd], eax
        mov     [args], eax                     ; bind(sfd, addr, len)
        mov     dword [args + 4], addr
        mov     dword [args + 8], addrlen
        NET     2
        mov     dword [args + 4], 1             ; listen(sfd, 1)
        NET     4
        mov     dword [args], 2                 ; another socket bound to the same port: EADDRINUSE
        mov     dword [args + 4], 1
        mov     dword [args + 8], 0
        NET     1
        mov     [args], eax
        mov     dword [args + 4], addr
        mov     dword [args + 8], addrlen
        NET     2
        cmp     eax, -98
        jne     .nb
        or      edi, 8
.nb:
        mov     eax, 2                          ; fork
        int     0x80
        test    eax, eax
        jnz     parent
        mov     dword [args], 2                 ; child: socket, connect, write "hi", exit
        mov     dword [args + 4], 1
        mov     dword [args + 8], 0
        NET     1
        mov     esi, eax
        mov     [args], eax
        mov     dword [args + 4], addr
        mov     dword [args + 8], addrlen
        NET     3
        mov     eax, 4
        mov     ebx, esi
        mov     ecx, hi
        mov     edx, 2
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
parent: mov     eax, [sfd]                      ; accept(sfd, peer, &plen)
        mov     [args], eax
        mov     dword [args + 4], peer
        mov     dword [plen], 16
        mov     dword [args + 8], plen
        NET     5
        mov     [cfd], eax
        cmp     word [peer], 2                  ; AF_INET, from 127.x.x.x
        jne     .np
        cmp     byte [peer + 4], 127
        jne     .np
        or      edi, 4
.np:
        mov     eax, 3                          ; read(cfd, buf, 2)
        mov     ebx, [cfd]
        mov     ecx, buf
        mov     edx, 2
        int     0x80
        cmp     word [buf], 'hi'
        jne     .eof
        or      edi, 1
.eof:   mov     eax, 3                          ; read(cfd, buf, 2): the end, once the child is gone
        mov     ebx, [cfd]
        mov     ecx, buf
        mov     edx, 2
        int     0x80
        test    eax, eax
        jnz     .w
        or      edi, 2
.w:     mov     eax, 114                        ; wait4(-1, 0, 0, 0)
        mov     ebx, -1
        xor     ecx, ecx
        xor     edx, edx
        xor     esi, esi
        int     0x80
        mov     ebx, edi
        mov     eax, 1
        int     0x80
addr:   dw      2                               ; AF_INET, port 8080 (big-endian), 127.0.0.1
        db      0x1f, 0x90, 127, 0, 0, 1
        times 8 db 0
addrlen equ     $ - addr
hi:     db      'hi'
filesz  equ     $ - $$
sfd:    dd      0
cfd:    dd      0
args:   times 6 dd 0
buf:    dd      0
plen:   dd      0
peer:   times 16 db 0
memsz   equ     $ - $$
