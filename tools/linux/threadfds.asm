; threadfds.asm — threads share their descriptor table, ends of pipes included: (A) a thread sleeps while the
; main thread closes a pipe's only write end and reads it: the end (0), not a wait for ever; (B) a thread
; closes a pipe's only write end and exits: the main thread's read is the end too. Prints "A 0" and "B 0",
; then exit_group(0), as Linux answers (Docker i386 prints "A 0", then its qemu-i386 user mode waits at B
; for ever: the reference is the kernel's rule, one table for all the threads). Ruby: a connect to a listener its own
; thread had closed said connected, a socket whose peer an exited thread had closed waited for ever.
;
;   nasm -f bin tools/linux/threadfds.asm -o THREADFDS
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
FLAGS   equ     0x10f00                          ; CLONE_VM|CLONE_FS|CLONE_FILES|CLONE_SIGHAND|CLONE_THREAD
_start: mov     eax, 42                          ; pipe(p1)
        mov     ebx, p1
        int     0x80
        mov     eax, 120                         ; clone: the sleeper
        mov     ebx, FLAGS
        mov     ecx, stack1
        xor     edx, edx
        xor     esi, esi
        xor     edi, edi
        int     0x80
        test    eax, eax
        jz      sleeper
        mov     eax, 6                           ; close(p1 write end), then read p1
        mov     ebx, [p1 + 4]
        int     0x80
        mov     eax, 3
        mov     ebx, [p1]
        mov     ecx, buf
        mov     edx, 4
        int     0x80
        add     al, '0'
        mov     [msga + 2], al
        mov     eax, 4
        mov     ebx, 1
        mov     ecx, msga
        mov     edx, 4
        int     0x80
        mov     eax, 42                          ; pipe(p2)
        mov     ebx, p2
        int     0x80
        mov     eax, 120                         ; clone: the closer
        mov     ebx, FLAGS
        mov     ecx, stack2
        xor     edx, edx
        xor     esi, esi
        xor     edi, edi
        int     0x80
        test    eax, eax
        jz      closer
        mov     eax, 162                         ; nanosleep(0.2 s): the closer closes and exits first
        mov     ebx, ts2
        xor     ecx, ecx
        int     0x80
        mov     eax, 3                           ; read p2
        mov     ebx, [p2]
        mov     ecx, buf
        mov     edx, 4
        int     0x80
        add     al, '0'
        mov     [msgb + 2], al
        mov     eax, 4
        mov     ebx, 1
        mov     ecx, msgb
        mov     edx, 4
        int     0x80
        mov     eax, 252                         ; exit_group(0): the sleeper too
        xor     ebx, ebx
        int     0x80
sleeper: mov    eax, 162                         ; nanosleep(1 s), for ever
        mov     ebx, ts
        xor     ecx, ecx
        int     0x80
        jmp     sleeper
closer: mov     eax, 6                           ; close(p2 write end); exit(0): this thread only
        mov     ebx, [p2 + 4]
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
ts:     dd      1, 0
ts2:    dd      0, 200000000
msga:   db      'A ?', 10
msgb:   db      'B ?', 10
filesz  equ     $ - $$
p1      equ     $$ + 0x1000
p2      equ     p1 + 8
buf     equ     p2 + 8
stack1  equ     $$ + 0x2000
stack2  equ     $$ + 0x3000
memsz   equ     0x3000
