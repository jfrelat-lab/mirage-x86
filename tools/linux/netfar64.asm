; netfar64.asm — netfar.asm's connection on x86-64: connect to 93.184.0.7:7, which waits; "ping" written, "pong" read, the
; end once its own side is shut. Exit status: 1 connected, 2 "pong", 4 the end -- 7.
;
;   nasm -f bin tools/linux/netfar64.asm -o NETFAR64 && chmod +x NETFAR64
        bits    64
        org     0x400000
ehdr:   db      0x7f, 'ELF', 2, 1, 1, 0
        times 8 db 0
        dw      2, 62
        dd      1
        dq      _start, phdr - $$, 0
        dd      0
        dw      ehsize, phsize, 1, 0, 0, 0
ehsize  equ     $ - ehdr
phdr:   dd      1, 7
        dq      0, $$, $$, filesz, filesz, 0x1000
phsize  equ     $ - phdr
%macro CALL3 4
        mov     eax, %1
        mov     edi, %2
        mov     esi, %3
        mov     edx, %4
        syscall
%endmacro
_start: xor     r12d, r12d
        CALL3   41, 2, 1, 0                     ; socket
        mov     r13d, eax
        CALL3   42, r13d, echo, 16              ; connect
        test    eax, eax
        jnz     .done
        or      r12d, 1
        CALL3   1, r13d, ping, 4
        CALL3   0, r13d, buf, 64
        cmp     eax, 4
        jne     .end
        cmp     dword [buf], 'pong'
        jne     .end
        or      r12d, 2
.end:   CALL3   48, r13d, 1, 0                  ; shutdown(fd, SHUT_WR)
        CALL3   0, r13d, buf, 64
        test    eax, eax
        jnz     .done
        or      r12d, 4
.done:  CALL3   60, r12d, 0, 0
echo:   db      2, 0, 0, 7, 93, 184, 0, 7
        dq      0
ping:   db      'ping'
buf:    times 64 db 0
filesz  equ     $ - $$
