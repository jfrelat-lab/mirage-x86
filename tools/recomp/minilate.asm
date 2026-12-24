; minilate.asm -- a "game" for tools/recomp/game.mjs (video 'vga') that points INT 8 at a handler of its
; own late, waits there for its ticks and lets it go before it ends: what Digger's level end does (its
; tune). Its keyboard is its own from the start (so the C and the oracle deliver its interrupts
; themselves). The profile ends with the BIOS's timer vector in place, yet the handler's ticks are to be
; modelled (oracle.mjs: the handler it last pointed INT 8 at), or the C and the oracle wait for them
; forever.
; nasm -f bin -o MINILATE.COM minilate.asm
        org 100h
start:  mov ax, 0013h
        int 10h
        mov dx, key                 ; INT 9 its own, for good
        mov ax, 2509h
        int 21h
        mov ax, 0A000h
        mov es, ax
        cld
frame:  in al, 60h                  ; the frame point (113h: GAMES.minilate.frameAt)
        cmp word [n], 10            ; at the 10th frame: the tune
        jne .run
        mov ax, 3508h
        int 21h
        mov [old8], bx
        mov [old8 + 2], es
        mov dx, tick
        mov ax, 2508h
        int 21h
        mov cx, 3                   ; three of its ticks, waited for
.tune:  mov ax, [ticks]
.wait:  cmp ax, [ticks]
        je .wait
        loop .tune
        push ds
        lds dx, [old8]              ; the BIOS's vector again
        mov ax, 2508h
        int 21h
        pop ds
        mov ax, 0A000h
        mov es, ax
.run:   mov di, [n]
        shl di, 1
        mov ax, [ticks]
        stosw
        mov cx, 30000               ; a while
.idle:  loop .idle
        inc word [n]
        and word [n], 3FFh
        jmp frame
tick:   push ax                     ; INT 8: a count and the EOI
        inc word [cs:ticks]
        mov al, 20h
        out 20h, al
        pop ax
        iret

key:    push ax                     ; INT 9: the scancode read, an EOI
        in al, 60h
        mov [cs:last], al
        mov al, 20h
        out 20h, al
        pop ax
        iret

old8    dw 0, 0
last    db 0
n       dw 0
ticks   dw 0
