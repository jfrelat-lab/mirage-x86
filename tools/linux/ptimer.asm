; ptimer.asm — a POSIX timer's signal reaching a process that computes without system calls. Prints
; "tmr: " then a letter per check (Y holds, N does not), and exits 0.
;
;   A  timer_create(CLOCK_MONOTONIC, SIGEV_SIGNAL, SIGRTMIN, value 1234ABCDh), timer_settime 50 ms:
;      a loop with no system call ends when the SA_SIGINFO handler runs
;   B  the handler's siginfo: si_code SI_TIMER (-2)
;   C  its si_value: the sigevent's value (PHP's max_execution_time handler checks it)
;   D  timer_delete: 0; E  the same id again: EINVAL
;
; PHP 8's ZTS builds (Docker's php images) arm such a timer for max_execution_time at startup.
; Docker i386/debian: "tmr: YYYYY".
;
;   nasm -f bin tools/linux/ptimer.asm -o PTIMER && chmod +x PTIMER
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

_start: mov     eax, 174                        ; rt_sigaction(SIGRTMIN, &act, 0, 8)
        mov     ebx, 34
        mov     ecx, act
        xor     edx, edx
        mov     esi, 8
        int     0x80
        mov     eax, 259                        ; timer_create(CLOCK_MONOTONIC, &sev, &tid)
        mov     ebx, 1
        mov     ecx, sev
        mov     edx, tid
        int     0x80
        mov     eax, 260                        ; timer_settime(tid, 0, &its, 0)
        mov     ebx, [tid]
        xor     ecx, ecx
        mov     edx, its
        xor     esi, esi
        int     0x80
        mov     ecx, 400000000                  ; A: spin, no system call, until the handler sets `got`
spin:   cmp     byte [got], 0
        jne     fired
        dec     ecx
        jnz     spin
        jmp     after
fired:  mov     byte [res], 'Y'
after:  mov     eax, 263                        ; D: timer_delete(tid)
        mov     ebx, [tid]
        int     0x80
        test    eax, eax
        jnz     .d
        mov     byte [res + 3], 'Y'
.d:     mov     eax, 263                        ; E: again, EINVAL
        mov     ebx, [tid]
        int     0x80
        cmp     eax, -22
        jne     .e
        mov     byte [res + 4], 'Y'
.e:     mov     eax, 4                          ; write(1, line, 11)
        mov     ebx, 1
        mov     ecx, line
        mov     edx, linelen
        int     0x80
        mov     eax, 1                          ; exit(0)
        xor     ebx, ebx
        int     0x80

handler:                                        ; (sig, siginfo *, ucontext *)
        mov     eax, [esp + 8]
        cmp     dword [eax + 8], -2             ; B: si_code SI_TIMER
        jne     .b
        mov     byte [res + 1], 'Y'
.b:     cmp     dword [eax + 20], 0x1234abcd    ; C: si_value
        jne     .c
        mov     byte [res + 2], 'Y'
.c:     mov     byte [got], 1
        ret

act:    dd      handler, 4, 0, 0, 0             ; sa_handler, SA_SIGINFO, restorer, mask
sev:    dd      0x1234abcd, 34, 0               ; sigev_value, sigev_signo, SIGEV_SIGNAL
        times 13 dd 0
its:    dd      0, 0, 0, 50000000               ; no interval; 50 ms
line:   db      'tmr: '
res:    db      'NNNNN', 10
linelen equ     $ - line
filesz  equ     $ - $$
tid:    dd      0
got:    db      0
memsz   equ     $ - $$
