; mkhome.asm -- a directory made in /root, as a program makes the one it keeps its settings in; the exit status is
; mkdir's answer, negated: 0, or 2 (ENOENT) when there is no /root.
; nasm -f bin tools/linux/mkhome.asm -o mkhome
bits 32
org 0x08048000
ehdr:   db 0x7f, "ELF", 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0
        dw 2, 3
        dd 1, start, phdr - ehdr, 0, 0
        dw 52, 32, 1, 0, 0, 0
phdr:   dd 1, 0, ehdr, ehdr, end - ehdr, end - ehdr, 7, 0x1000
name:   db "/root/.game", 0
start:  mov eax, 39                     ; mkdir(name, 0755)
        mov ebx, name
        mov ecx, 0755o
        int 80h
        mov ebx, eax
        neg ebx
        mov eax, 1
        int 80h
end:
