; minivga.asm -- a VGA "game" for tools/recomp/game.mjs (video 'vga'): what Juggler needed of the
; static recompiler, in a program that can be committed. nasm -f bin -o MINIVGA.COM minivga.asm
;   * code it wrote: its body copied 2000h bytes up and run there (an unpacker's, a loader's work):
;     translated from a snapshot after it, not from its entry (game.mjs, oracle.mjs `wrote`)
;   * VBE on a machine with no mode listed: a standard mode through 4F02h, 4F03h, failing 4F05h/4F07h
;   * the x87's control word set in one place (precision single, rounding chop) and used in a
;     function of its own
;   * PUSHAD and POPAD
;   * frames of mode 13h (A000 and the DAC), a frame point at each read of port 60h
        org 100h
start:  mov si, body
        mov di, body + 2000h
        mov cx, body_end - body
        cld
        rep movsb
        jmp body + 2000h

; The body: run 2000h bytes above where it was assembled; its jumps and calls are relative, its data
; (below) stays where it is.
body:   mov ax, 4F02h               ; mode 13h through VBE (BX < 100h: a standard mode)
        mov bx, 0013h
        int 10h
        mov [r02], ax
        mov ax, 4F05h               ; a window: no VBE mode, fails (014Fh)
        xor bx, bx
        xor dx, dx
        int 10h
        mov [r05], ax
        mov ax, 4F07h               ; a display start: fails too
        xor bx, bx
        xor cx, cx
        xor dx, dx
        int 10h
        mov [r07], ax
        mov ax, 4F03h               ; the current mode: 13h
        int 10h
        mov [r03], bx
        mov ax, 0A000h
        mov es, ax
        xor di, di
        mov word [n], 1
        mov eax, 12345678h
        mov ebx, 9ABCDEF0h
        mov ecx, 0FEDCBA98h
        mov edx, 76543210h
        mov esi, 13572468h
        mov ebp, 24681357h

frame:  push ax
        in al, 60h                  ; the frame point (its byte the platform's: not kept)
        pop ax
        pushad
        xor eax, eax
        xor ebx, ebx
        xor ecx, ecx
        xor edx, edx
        mov ebp, eax
        mov esi, eax
        popad                       ; all back, ESP's slot skipped
        rol eax, 3
        add ebx, eax
        xor ecx, ebx
        sub edx, ecx
        call setcw
        call compute
        mov cx, 8                   ; eight pixels of the result, its four bytes, the call's
.px:    mov al, [res]               ; answers, EAX's and EDX's
        add al, cl
        stosb
        mov al, [res + 1]
        stosb
        mov al, [res + 2]
        stosb
        mov al, [res + 3]
        stosb
        loop .px
        mov al, [r02]
        stosb
        mov al, [r05 + 1]
        stosb
        mov al, [r07 + 1]
        stosb
        mov al, [r03]
        stosb
        mov [es:di], eax
        add di, 4
        mov [es:di], edx
        add di, 4
        inc word [n]
        cmp word [n], 101           ; a hundred frames
        jb frame
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

; The control word: precision single (PC=00), rounding toward zero (RC=11), all exceptions masked.
setcw:  fninit
        fldcw [cw]
        ret

; res = n / 3 * 7 + sqrt(n), scaled by 2^20 and stored as an integer: its low bits are the
; precision's and the rounding's.
compute:
        fild word [n]
        fidiv word [three]
        fimul word [seven]
        call root
        faddp st1, st0
%rep 50                             ; (too long to be inlined: a C function of its own)
        fmul dword [one]
%endrep
        fmul dword [scale]
        fistp dword [res]
        ret
root:   fild word [n]
        fsqrt
        ret
body_end:

cw      dw 0C7Fh
three   dw 3
seven   dw 7
scale   dd 1048576.0
one     dd 1.0
n       dw 0
res     dd 0
r02     dw 0
r05     dw 0
r07     dw 0
r03     dw 0
