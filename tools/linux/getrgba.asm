; getrgba.asm -- SDL 1.2's SDL_GetRGBA in x86, what src/hle/sdl12.js puts in the library it makes.
; nasm -f bin tools/linux/getrgba.asm -o getrgba
; void SDL_GetRGBA(Uint32 pixel, SDL_PixelFormat *fmt, Uint8 *r, Uint8 *g, Uint8 *b, Uint8 *a), cdecl.
; A format of 4 bytes with 8 bits a channel (every loss 0, or no alpha mask) is answered here; any other goes to
; the trap (`slow`), whose JavaScript answers them all. The last 5 bytes are the jump elfso.js points at the stub.
bits 32
org 0
        push ebx
        mov edx, [esp + 12]             ; fmt
        cmp byte [edx + 5], 4           ; BytesPerPixel
        jne slow
        mov eax, [edx + 6]              ; Rloss, Gloss, Bloss, Aloss
        test eax, 0xffffff
        jnz slow
        mov ebx, 255                    ; no alpha mask: opaque
        cmp dword [edx + 28], 0         ; Amask
        je alpha
        shr eax, 24
        jnz slow
        mov ebx, [esp + 8]
        and ebx, [edx + 28]
        mov cl, [edx + 13]              ; Ashift
        shr ebx, cl
alpha:  mov eax, [esp + 28]             ; a, which may be null
        test eax, eax
        jz red
        mov [eax], bl
red:    mov ebx, [esp + 8]
        and ebx, [edx + 16]
        mov cl, [edx + 10]
        shr ebx, cl
        mov eax, [esp + 16]
        test eax, eax
        jz slow
        mov [eax], bl
        mov ebx, [esp + 8]
        and ebx, [edx + 20]
        mov cl, [edx + 11]
        shr ebx, cl
        mov eax, [esp + 20]
        test eax, eax
        jz slow
        mov [eax], bl
        mov ebx, [esp + 8]
        and ebx, [edx + 24]
        mov cl, [edx + 12]
        shr ebx, cl
        mov eax, [esp + 24]
        test eax, eax
        jz slow
        mov [eax], bl
        pop ebx
        ret
slow:   pop ebx
        db 0xe9                         ; jmp near: the stub
        dd 0
