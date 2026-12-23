; spinbg.asm -- a parent that computes goes on while its child, a process of JavaScript, computes too.
; nasm -f bin tools/linux/spinbg.asm -o spinbg
; fork; the child execs /usr/bin/node -e "for(;;);", which makes no system call and never ends. The parent counts long
; enough to be preempted several times, sends SIGTERM, waits and exits with the signal of its child's end: 15 on Linux.
bits 32
org 0x08048000
ehdr:   db 0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw 2, 3
        dd 1, start, 52, 0, 0
        dw 52, 32, 1, 0, 0, 0
        dd 1, 0, $$, $$, fend - $$, fend - $$, 7, 4096
start:  mov eax, 2                      ; fork
        int 0x80
        test eax, eax
        jz child
        mov ebp, eax
        mov ecx, 30000000
count:  dec ecx
        jnz count
        mov eax, 37                     ; kill(child, SIGTERM)
        mov ebx, ebp
        mov ecx, 15
        int 0x80
        mov eax, 7                      ; waitpid(child, &status, 0)
        mov ebx, ebp
        mov ecx, status
        xor edx, edx
        int 0x80
        mov ebx, [status]
        and ebx, 0x7f
        mov eax, 1
        int 0x80
child:  mov eax, 11                     ; execve
        mov ebx, node
        mov ecx, argv
        mov edx, none
        int 0x80
        mov eax, 1
        mov ebx, 99
        int 0x80
argv:   dd node, dash, loop
none:   dd 0
status: dd 0
node:   db '/usr/bin/node', 0
dash:   db '-e', 0
loop:   db 'for(;;);', 0
fend:
