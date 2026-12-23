; napsig.asm -- a sleep a signal ends says what was left of it.
; nasm -f bin tools/linux/napsig.asm -o napsig
; setitimer rings in 50 ms during a nanosleep of 5 s, whose handler does nothing: EINTR, 4 s and more left. Exits with
; 16 * (EINTR came back) + the seconds left: 20 on i386 Linux.
bits 32
org 0x08048000
ehdr:   db 0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw 2, 3
        dd 1, start, 52, 0, 0
        dw 52, 32, 1, 0, 0, 0
        dd 1, 0, $$, $$, fend - $$, fend - $$, 7, 4096
start:  mov eax, 67                     ; sigaction(SIGALRM, &act, 0)
        mov ebx, 14
        mov ecx, act
        xor edx, edx
        int 0x80
        mov eax, 104                    ; setitimer(ITIMER_REAL, &ring, 0)
        xor ebx, ebx
        mov ecx, ring
        xor edx, edx
        int 0x80
        mov eax, 162                    ; nanosleep(&nap, &left)
        mov ebx, nap
        mov ecx, left
        int 0x80
        mov ebx, [left]
        cmp eax, -4
        jne out
        add ebx, 16
out:    mov eax, 1
        int 0x80
hand:   ret
act:    dd hand, 0, 0, 0
ring:   dd 0, 0, 0, 50000
nap:    dd 5, 0
left:   dd 0, 0
fend:
