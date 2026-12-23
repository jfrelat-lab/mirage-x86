; getrgbacall.asm -- calls SDL_GetRGBA, from a library the test places at 0x08050000, on each case of a table.
; nasm -f bin tools/linux/getrgbacall.asm -o getrgbacall
; The test fills, before the program runs: [0x08060000] the function, [0x08060004] the cases' count, and from
; 0x08060010 the cases, 16 bytes each: pixel, fmt, out (4 bytes: r g b a), 0. EBX and ESI are to be kept: exit 7.
bits 32
org 0x08048000
ehdr:   db 0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw 2, 3
        dd 1, start, 52, 0, 0
        dw 52, 32, 1, 0, 0, 0
        dd 1, 0, $$, $$, fend - $$, 0x100000, 7, 4096
start:  mov esi, 0x08060010
        mov ebx, 7
        mov edi, [0x08060004]
next:   mov eax, [esi + 8]
        lea ecx, [eax + 3]
        push ecx
        lea ecx, [eax + 2]
        push ecx
        lea ecx, [eax + 1]
        push ecx
        push eax
        push dword [esi + 4]
        push dword [esi]
        call [0x08060000]
        add esp, 24
        add esi, 16
        dec edi
        jnz next
        mov eax, 1
        int 0x80
fend:
