; sigloop.asm -- a caught signal reaches a process that makes no system call.
; nasm -f bin tools/linux/sigloop.asm -o sigloop
; A child loops for ever; its SIGINT handler writes "caught" and exits with 7; the parent sleeps 50 ms, sends
; SIGINT, waits, and writes "ended 7". i386 Linux: "caught\nended 7\n".
bits 32
org 0x08048000
ehdr:   db 0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw 2, 3
        dd 1, start, 52, 0, 0
        dw 52, 32, 1, 0, 0, 0
        dd 1, 0, $$, $$, fend - $$, fend - $$, 7, 4096
start:  mov eax, 67                     ; sigaction(SIGINT, &act, 0)
        mov ebx, 2
        mov ecx, act
        xor edx, edx
        int 0x80
        mov eax, 2                      ; fork
        int 0x80
        test eax, eax
        jz $
        mov [pid], eax
        mov eax, 162                    ; nanosleep 50 ms
        mov ebx, nap
        xor ecx, ecx
        int 0x80
        mov eax, 37                     ; kill(child, SIGINT)
        mov ebx, [pid]
        mov ecx, 2
        int 0x80
        mov eax, 7                      ; waitpid(child, &status, 0)
        mov ebx, [pid]
        mov ecx, status
        xor edx, edx
        int 0x80
        mov al, [status + 1]
        add [end7], al
        mov ecx, ended
        mov edx, 8
        call say
        mov eax, 1
        xor ebx, ebx
        int 0x80
hand:   mov ecx, caught
        mov edx, 7
        call say
        mov eax, 1                      ; _exit(7)
        mov ebx, 7
        int 0x80
say:    mov eax, 4
        mov ebx, 1
        int 0x80
        ret
act:    dd hand, 0, 0, 0
nap:    dd 0, 50000000
pid:    dd 0
status: dd 0
caught: db 'caught', 10
ended:  db 'ended '
end7:   db '0', 10
fend:
