; netfar.asm — a connection beyond the machine (src/net.js), as a client makes one: the address of a.test asked of a name
; server (a datagram to 127.0.0.1:53), a blocking connect to it on port 7, "ping" written, "pong" read, its own side shut,
; the end read; then a non-blocking connect to 192.0.2.9:9 (EINPROGRESS), poll until it says, SO_ERROR: refused.
; Exit status: 1 the name's address, 2 "pong", 4 the end, 8 the refusal -- 15. With no network: 0 (no datagrams).
;
;   nasm -f bin tools/linux/netfar.asm -o NETFAR && chmod +x NETFAR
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
%macro NET 2-7 0, 0, 0, 0, 0                    ; socketcall(%1, { %2, ... })
        mov     dword [args], %2
        mov     dword [args + 4], %3
        mov     dword [args + 8], %4
        mov     dword [args + 12], %5
        mov     dword [args + 16], %6
        mov     dword [args + 20], %7
        mov     eax, 102
        mov     ebx, %1
        mov     ecx, args
        int     0x80
%endmacro
%macro IO 3                                     ; read (3) or write (4) on esi
        mov     eax, %1
        mov     ebx, esi
        mov     ecx, %2
        mov     edx, %3
        int     0x80
%endmacro
_start: xor     edi, edi
        NET     1, 2, 2                         ; socket(AF_INET, SOCK_DGRAM)
        test    eax, eax
        js      near done
        mov     esi, eax
        NET     11, esi, query, querylen, 0, dns, 16
        mov     dword [len], 16
        NET     12, esi, buf, 512, 0, from, len
        cmp     eax, querylen + 16              ; the question back and one record
        jne     near tcp
        cmp     word [buf], 0x524d
        jne     near tcp
        cmp     dword [from + 4], 0x0100007f    ; from the server asked
        jne     near tcp
        mov     eax, [buf + querylen + 12]
        mov     [echo + 4], eax
        or      edi, 1
tcp:    NET     1, 2, 1                         ; socket(AF_INET, SOCK_STREAM), connect, write, read
        mov     esi, eax
        NET     3, esi, echo, 16
        test    eax, eax
        jnz     near refused
        IO      4, ping, 4
        IO      3, buf, 64
        cmp     eax, 4
        jne     .end
        cmp     dword [buf], 'pong'
        jne     .end
        or      edi, 2
.end:   NET     13, esi, 1                      ; shutdown(fd, SHUT_WR)
        IO      3, buf, 64
        test    eax, eax
        jnz     refused
        or      edi, 4
refused:
        NET     1, 2, 0x801                     ; SOCK_STREAM | SOCK_NONBLOCK
        mov     [pfd], eax
        mov     esi, eax
        NET     3, esi, nobody, 16
        cmp     eax, -115
        jne     done
        mov     eax, 168                        ; poll(pfd, 1, -1)
        mov     ebx, pfd
        mov     ecx, 1
        mov     edx, -1
        int     0x80
        cmp     eax, 1
        jne     done
        mov     dword [len], 4
        NET     15, esi, 1, 4, buf, len         ; getsockopt(SOL_SOCKET, SO_ERROR)
        cmp     dword [buf], 111
        jne     done
        or      edi, 8
done:   mov     ebx, edi
        mov     eax, 1
        int     0x80
dns:    db      2, 0, 0, 53, 127, 0, 0, 1
        dd      0, 0
echo:   db      2, 0, 0, 7, 0, 0, 0, 0
        dd      0, 0
nobody: db      2, 0, 0, 9, 192, 0, 2, 9
        dd      0, 0
query:  db      'MR', 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 'a', 4, 'test', 0, 0, 1, 0, 1
querylen equ    $ - query
ping:   db      'ping'
pfd:    dd      0
        dw      4, 0
filesz  equ     $ - $$
args:   times 6 dd 0
len:    dd      0
from:   times 16 db 0
buf:    times 512 db 0
memsz   equ     $ - $$
