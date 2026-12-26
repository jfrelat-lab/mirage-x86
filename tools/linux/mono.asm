; mono.asm — what Mono asks of i386 Linux as Unity 4's player starts: System V semaphores, its threads stopped one by
; one with tgkill, /proc/self/maps, a finite number of descriptors, a real-time policy for the sound's thread.
; Exit status bits: 0 semget, SETVAL and semop count, and a semop that cannot be done now is EAGAIN; 1 a semop waits for
; the child's; 2 tgkill runs the handler in the thread named, a handler set after that thread started; 3 /proc/self/maps
; names the stack; 4 RLIMIT_NOFILE is finite; 5 SCHED_FIFO goes to 99 and is told back; 6 a tgkill to no thread is ESRCH.
; 7 /sys/devices opens. 255. MIRAGE had no semaphores, no maps, and tgkill signalled its caller.
;
;   nasm -f bin tools/linux/mono.asm -o MONO && chmod +x MONO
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
semop:  mov     eax, 117                        ; ipc(SEMOP, id, 1, 0, ptr = ESI)
        mov     ebx, 1
        mov     ecx, [id]
        mov     edx, 1
        mov     edi, esi
        xor     esi, esi
        int     0x80
        ret
_start: xor     ebp, ebp
        mov     eax, 117                        ; ipc(SEMGET, IPC_PRIVATE, 1, IPC_CREAT|0600)
        mov     ebx, 2
        xor     ecx, ecx
        mov     edx, 1
        mov     esi, 0o1600
        int     0x80
        test    eax, eax
        js      .maps
        mov     [id], eax
        mov     eax, 117                        ; ipc(SEMCTL, id, 0, SETVAL, &1)
        mov     ebx, 3
        mov     ecx, [id]
        xor     edx, edx
        mov     esi, 16
        mov     edi, one
        int     0x80
        mov     esi, take                       ; 1 -> 0
        call    semop
        test    eax, eax
        jnz     .wait
        mov     esi, take                       ; 0: not now
        call    semop
        cmp     eax, -11
        jne     .wait
        or      ebp, 1
.wait:  mov     eax, 2                          ; fork: the child gives one
        int     0x80
        test    eax, eax
        jnz     .par
        mov     esi, give
        call    semop
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
.par:   mov     esi, takew                      ; and the parent waits for it
        call    semop
        test    eax, eax
        jnz     .rm
        or      ebp, 2
.rm:    mov     eax, 117                        ; IPC_RMID
        mov     ebx, 3
        mov     ecx, [id]
        xor     edx, edx
        xor     esi, esi
        mov     edi, one
        int     0x80
.maps:  mov     eax, 5                          ; open("/proc/self/maps")
        mov     ebx, maps
        xor     ecx, ecx
        int     0x80
        test    eax, eax
        js      .lim
        mov     ebx, eax
        mov     eax, 3
        mov     ecx, buf
        mov     edx, 4096
        int     0x80
        test    eax, eax
        jle     .lim
        mov     ecx, eax
        mov     esi, buf
.scan:  cmp     dword [esi], '[sta'
        je      .has
        inc     esi
        loop    .scan
        jmp     .lim
.has:   or      ebp, 8
.lim:   mov     eax, 191                        ; ugetrlimit(RLIMIT_NOFILE)
        mov     ebx, 7
        mov     ecx, buf
        int     0x80
        cmp     dword [buf], 0x7fffffff
        jae     .sched
        or      ebp, 16
.sched: mov     eax, 159                        ; sched_get_priority_max(SCHED_FIFO)
        mov     ebx, 1
        int     0x80
        cmp     eax, 99
        jne     .thr
        mov     eax, 156                        ; sched_setscheduler(0, SCHED_FIFO, {1}), then back to SCHED_OTHER
        xor     ebx, ebx
        mov     ecx, 1
        mov     edx, one
        int     0x80
        mov     eax, 157
        xor     ebx, ebx
        int     0x80
        cmp     eax, 1
        jne     .thr
        mov     eax, 156
        xor     ebx, ebx
        xor     ecx, ecx
        mov     edx, zero
        int     0x80
        or      ebp, 32
.thr:   mov     eax, 120                        ; clone(VM|FS|FILES|SIGHAND|THREAD|SYSVSEM)
        mov     ebx, 0x50f00
        mov     ecx, stack
        xor     edx, edx
        xor     esi, esi
        xor     edi, edi
        int     0x80
        test    eax, eax
        jz      thread
        mov     [tid], eax
        mov     eax, 174                        ; rt_sigaction(SIGUSR1), after it started
        mov     ebx, 10
        mov     ecx, act
        xor     edx, edx
        mov     esi, 8
        int     0x80
        mov     eax, 20
        int     0x80
        mov     ebx, eax
        mov     eax, 270                        ; tgkill(getpid(), tid, SIGUSR1)
        mov     ecx, [tid]
        mov     edx, 10
        int     0x80
        mov     edi, 200                        ; two seconds at most
.look:  cmp     dword [who], 0
        jne     .said
        mov     eax, 162                        ; nanosleep(10 ms)
        mov     ebx, tick
        xor     ecx, ecx
        int     0x80
        dec     edi
        jnz     .look
.said:  mov     eax, [who]
        cmp     eax, [tid]
        jne     .none
        or      ebp, 4
.none:  mov     eax, 20
        int     0x80
        mov     ebx, eax
        mov     eax, 270                        ; tgkill(getpid(), no such thread, 0)
        mov     ecx, 0x3ffff0
        xor     edx, edx
        int     0x80
        cmp     eax, -3
        jne     .end
        or      ebp, 64
.end:   mov     eax, 5                          ; open("/sys/devices", O_DIRECTORY)
        mov     ebx, sys
        mov     ecx, 0x10000
        int     0x80
        test    eax, eax
        js      .out
        or      ebp, 128
.out:   mov     ebx, ebp
        mov     eax, 252                        ; exit_group
        int     0x80
thread: mov     eax, 162
        mov     ebx, tick
        xor     ecx, ecx
        int     0x80
        jmp     thread
hand:   mov     eax, 224                        ; gettid
        int     0x80
        mov     [who], eax
        ret
back:   pop     eax                             ; the signal's number
        mov     eax, 119                        ; sigreturn
        int     0x80
act:    dd      hand, 0x04000000, back, 0, 0    ; SA_RESTORER
one:    dd      1
zero:   dd      0
tick:   dd      0, 10000000
take:   dw      0, -1, 0x800                    ; IPC_NOWAIT
takew:  dw      0, -1, 0
give:   dw      0, 1, 0
maps:   db      '/proc/self/maps', 0
sys:    db      '/sys/devices', 0
filesz  equ     $ - $$
        absolute $$ + filesz
        alignb  4
id:     resd    1
tid:    resd    1
who:    resd    1
buf:    resb    4096
        resb    4096
stack:
memsz   equ     $ - $$
