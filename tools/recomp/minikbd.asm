; minikbd.asm -- a small CGA "game" with interrupt handlers of its own, for tools/recomp/game.mjs: what
; DIGGER needed of the static recompiler, in a program that can be committed.
; nasm -f bin -o MINIKBD.COM minikbd.asm
;   * INT 8 and INT 9 pointed into its own code (INT 21h AH=35h/25h) after some work: the C delivers
;     nothing before then (game.mjs `hooked`), its handlers after, at the delivery points
;   * the PIT's counter 0 reprogrammed (43h, 40h): the tick's period, MIRAGE's
;   * the keyboard handler as a game's: STI, port 60h, port 61h's acknowledge, a table of the keys held
;     (make and break), CLI, EOI at 20h
;   * the pace from the ticks (a wait on the count the handler moves), a frame point at a fixed address
;     (game.mjs frameAt), and a block the keys held move about the screen
        org 100h
        jmp near init

; 103h: the frame point (GAMES.minikbd.frameAt)
frame:  mov ax, [ticks]
.wait:  cmp ax, [ticks]
        je .wait
        test byte [held+01h], 1     ; ESC: restore, leave
        jnz quit
        mov si, moves
.key:   lodsb                       ; the scancode, then the move
        or al, al
        jz .moved
        mov bl, al
        xor bh, bh
        lodsw
        test byte [held+bx], 1
        jz .key
        add [pos], ax
        and word [pos], 1FFEh
        jmp .key
.moved: mov di, [pos]
        mov al, [ticks]
        and al, 3
        mov ah, 55h
        mul ah
        mov ah, al
        mov cx, 4
        rep stosw
        mov di, [pos]
        add di, 2000h
        mov ax, [keys]
        stosw
        jmp frame

quit:   cli
        mov al, 36h
        out 43h, al
        xor al, al
        out 40h, al
        out 40h, al
        push ds
        lds dx, [old8]
        mov ax, 2508h
        int 21h
        pop ds
        push ds
        lds dx, [old9]
        mov ax, 2509h
        int 21h
        pop ds
        sti
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

; INT 8: the count, an EOI
isr8:   sti
        push ax
        inc word [cs:ticks]
        mov al, 20h
        out 20h, al
        pop ax
        iret

; INT 9: the scancode, port B's acknowledge, the key held or let go, a count of the presses, an EOI
isr9:   sti
        push ax
        push bx
        in al, 60h
        mov ah, al
        in al, 61h
        or al, 80h
        out 61h, al
        and al, 7Fh
        out 61h, al
        mov bl, ah
        and bx, 7Fh
        test ah, 80h
        jnz .up
        mov byte [cs:held+bx], 1
        inc word [cs:keys]
        jmp .eoi
.up:    mov byte [cs:held+bx], 0
.eoi:   cli
        mov al, 20h
        out 20h, al
        pop bx
        pop ax
        iret

init:   mov ax, 0004h
        int 10h
        mov ax, 0B800h
        mov es, ax
        cld
        ; some work before the handlers go in (the C delivers nothing before they do)
        xor di, di
        mov cx, 2000h
        mov ax, 0AAAAh
        rep stosw
        mov ax, 3508h
        int 21h
        mov [old8], bx
        mov [old8+2], es
        mov ax, 3509h
        int 21h
        mov [old9], bx
        mov [old9+2], es
        mov ax, 0B800h
        mov es, ax
        cli
        mov dx, isr8
        mov ax, 2508h
        int 21h
        mov dx, isr9
        mov ax, 2509h
        int 21h
        mov al, 36h                 ; counter 0 sixteen times as fast
        out 43h, al
        xor al, al
        out 40h, al
        mov al, 10h
        out 40h, al
        sti
        jmp frame

moves:  db 48h
        dw -80
        db 50h
        dw 80
        db 4Bh
        dw -2
        db 4Dh
        dw 2
        db 0
ticks:  dw 0
keys:   dw 0
pos:    dw 1000h
old8:   dd 0
old9:   dd 0
held:   times 128 db 0
