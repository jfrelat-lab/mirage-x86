; loadobj.asm -- calls SDL_LoadObject, SDL_LoadFunction and SDL_UnloadObject of the library src/hle/sdl12.js makes, whose
; slots test.js fills with the three functions here in place of libdl's (the table at `ours`); the exit status is 42 when
; each was called with its arguments, dlopen with RTLD_NOW and the stack aligned to 16 bytes.
; nasm -f bin tools/linux/loadobj.asm -o loadobj
bits 32
org 0x08048000
ehdr:   db 0x7f, "ELF", 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0
        dw 2, 3
        dd 1, start, phdr - ehdr, 0, 0
        dw 52, 32, 1, 0, 0, 0
phdr:   dd 1, 0, ehdr, ehdr, end - ehdr, 0x100000, 7, 0x1000
ours:   dd open, sym, close             ; 08048054h
T       equ 0x08060000                  ; the library's three functions, from test.js
start:  and esp, -16
        sub esp, 12
        push 0x1000                     ; the name: aligned at the call, as gcc does
        call [T]
        mov esi, eax                    ; 1002h
        push 0x20
        push esi
        call [T + 4]                    ; 1002h - 20h = 0FE2h
        add esi, eax                    ; 1FE4h
        push esi
        call [T + 8]                    ; 1FE4h - 1FBAh = 42
        mov ebx, eax
        mov eax, 1
        int 80h
open:   mov eax, [esp + 4]
        add eax, [esp + 8]
        lea ecx, [esp + 4]
        and ecx, 15
        shl ecx, 8
        add eax, ecx                    ; (0 when aligned)
        ret
sym:    mov eax, [esp + 4]
        sub eax, [esp + 8]
        ret
close:  mov eax, [esp + 4]
        sub eax, 0x1fba
        ret
end:
