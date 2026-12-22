; miniega.asm -- a planar VGA "game" for tools/recomp/game.mjs (video 'vga'): the card's four planes
; behind A000 as the translated C models them (rc.h RC_PLANAR), in a program that can be committed.
; nasm -f bin -o MINIEGA.COM miniega.asm
;   * mode 0Dh: write modes 0 (set/reset, enable set/reset, rotate, AND/OR/XOR, bit mask, map mask),
;     1 (the latches), 2 and 3; read modes 0 (read map) and 1 (colour compare, colour don't care)
;   * a byte, a word and a dword stored in the window, a word read from it, REP STOSB and REP MOVSB in it
;   * the registers by byte OUTs and by word OUTs (index and data at once), read back by IN
;   * the attribute controller's palette and registers (its flip-flop reset by a read of 3DAh), the
;     CRTC's start address, offset, line compare
;   * then mode 13h unchained (Mode X): the map mask choosing the planes of a pixel
;   * a frame at each read of port 60h: the planes, the registers, the DAC
        org 100h
start:  mov ax, 000Dh
        int 10h
        mov ax, 0A000h
        mov es, ax
        cld
        mov byte [es:20000], 0A5h   ; kept by a mode set with AL bit 7
        mov ax, 008Dh
        int 10h
        mov word [n], 1

frame:  in al, 60h                  ; the frame point
        mov bx, [n]

; Write mode 0: set/reset on planes 0 and 2, the rest the CPU's byte rotated, ORed with the latches
; through a bit mask; the map mask leaving plane 3 alone.
        mov dx, 3C4h
        mov ax, 0702h               ; map mask 7 (word OUT: index 2, data 7)
        out dx, ax
        mov dx, 3CEh
        mov al, 0
        out dx, al
        inc dx
        mov al, bl                  ; set/reset: n
        out dx, al
        dec dx
        mov ax, 0501h               ; enable set/reset 5
        out dx, ax
        mov al, bl
        and al, 7
        mov ah, al
        or ah, 10h                  ; rotate n&7, function OR
        mov al, 3
        out dx, ax
        mov ah, bl
        xor ah, 5Ah                 ; bit mask
        mov al, 8
        out dx, ax
        mov di, bx
        and di, 0FFh
        add di, 40
        mov al, [es:di + 400]       ; the latches from another byte
        mov al, bl
        mov ah, 33h
        mov [es:di], al             ; a byte
        mov [es:di + 80], ax        ; a word
        mov dword [es:di + 160], 0C3A55A3Ch ; and a dword
; The function AND, then XOR, with the rest of the pipeline as it is.
        mov ax, 0803h
        out dx, ax
        mov al, [es:di + 1]
        mov byte [es:di + 240], 0F0h
        mov ax, 1803h
        out dx, ax
        mov al, [es:di + 2]
        mov byte [es:di + 320], 0Fh
        mov ax, 0003h               ; function and rotate back to none
        out dx, ax
        mov ax, 0001h               ; enable set/reset off
        out dx, ax
        mov ax, 0FF08h              ; bit mask off
        out dx, ax
        mov dx, 3C4h
        mov ax, 0F02h
        out dx, ax

; Write mode 1: the latches of a row copied to another (REP MOVSB through the window).
        mov dx, 3CEh
        mov ax, 0105h
        out dx, ax
        push ds
        push es
        pop ds
        mov si, 0
        mov di, 8000
        add di, bx
        mov cx, 200
        rep movsb
        pop ds

; Write mode 2: a colour (n&15) a pixel, through a bit mask of one pixel.
        mov ax, 0205h
        out dx, ax
        mov cx, 16
        mov di, 4000
.wm2:   mov ah, 80h
        mov al, cl
        and al, 7
        push cx
        mov cl, al
        shr ah, cl
        pop cx
        mov al, 8
        out dx, ax
        mov al, [es:di]             ; the latches
        mov al, bl
        add al, cl
        mov [es:di], al
        inc di
        loop .wm2

; Write mode 3: the CPU's byte, rotated, ANDed with the bit mask; set/reset the colour.
        mov ax, 0FF08h
        out dx, ax
        mov ax, 0305h
        out dx, ax
        mov ah, bl
        and ah, 0Fh
        mov al, 0
        out dx, ax                  ; set/reset
        mov ax, 0203h               ; rotate 2
        out dx, ax
        mov di, 4400
        mov al, [es:di]
        mov al, bl
        or al, 81h
        mov [es:di], al
        mov ax, 0003h
        out dx, ax

; REP STOSB in write mode 0, and back to defaults.
        mov ax, 0005h
        out dx, ax
        mov di, 6000
        mov al, bl
        mov cx, 300
        rep stosb

; Read mode 0: plane (n&3)'s byte; read mode 1: the colours equal to n&15 with plane 3 not cared
; about. Each stored in the program's memory, then drawn back in write mode 0.
        mov ah, bl
        and ah, 3
        mov al, 4
        out dx, ax                  ; read map
        mov si, 0
        add si, bx
        mov al, [es:si + 40]
        mov [r0], al
        mov ax, [es:si + 120]       ; a word read
        mov [r0 + 1], ax
        mov ax, 0805h               ; read mode 1
        out dx, ax
        mov ah, bl
        and ah, 0Fh
        mov al, 2
        out dx, ax                  ; colour compare
        mov ax, 0707h               ; colour don't care: plane 3 not
        out dx, ax
        mov al, [es:4000]
        mov [r0 + 3], al
        mov al, [es:si + 40]
        mov [r0 + 4], al
        mov ax, 0005h
        out dx, ax
        mov ax, 0F07h
        out dx, ax
; The registers read back.
        mov al, 3
        out dx, al
        inc dx
        in al, dx
        mov [r0 + 5], al
        mov dx, 3C4h
        mov al, 2
        out dx, al
        inc dx
        in al, dx
        mov [r0 + 6], al
        mov dx, 3CEh
        mov al, 8
        out dx, al
        in ax, dx                   ; a word IN: the index, the high byte zero
        mov [r0 + 7], ax
        mov dx, 3DAh
        in al, dx
        mov dx, 3C0h
        mov al, 0Bh                 ; palette access (PAS clear) and the index read back
        out dx, al
        in al, dx
        mov [r0 + 9], al
        mov al, 20h
        out dx, al
        mov al, 33h                 ; 13h, PAS set, read back
        out dx, al
        in al, dx
        mov [r0 + 10], al
        mov al, bl
        and al, 7
        out dx, al
        mov al, 20h
        out dx, al
        mov di, 9000
        mov si, r0
        mov cx, 11
.rb:    mov al, [es:di]
        lodsb
        stosb
        loop .rb

; The attribute controller: palette entry n&15 and the pel panning, its flip-flop reset first.
        mov dx, 3DAh
        in al, dx
        mov dx, 3C0h
        mov al, bl
        and al, 0Fh
        out dx, al
        mov al, bl
        and al, 3Fh
        out dx, al
        mov al, 33h                 ; 13h with the palette enabled (PAS)
        out dx, al
        mov al, bl
        and al, 7
        out dx, al
        mov al, 20h
        out dx, al
; The CRTC: the start address, the offset, the line compare.
        mov dx, 3D4h
        mov ah, bl
        mov al, 0Dh
        out dx, ax
        mov ax, 0C0Ch
        out dx, ax
        mov ah, bl
        and ah, 7
        add ah, 28h
        mov al, 13h
        out dx, ax
        mov al, 18h
        out dx, al
        inc dx
        mov al, bl
        out dx, al

        inc word [n]
        cmp word [n], 41
        jb frame

; Mode X: mode 13h, chain-4 off, then pixels by plane.
        mov ax, 000Dh               ; the planes cleared
        int 10h
        mov ax, 0013h
        int 10h
        mov dx, 3C4h
        mov ax, 0604h
        out dx, ax
        mov dx, 3D4h
        mov ax, 0014h
        out dx, ax
        mov ax, 0E317h
        out dx, ax
modex:  in al, 60h
        mov bx, [n]
        mov dx, 3C4h
        mov cx, 4
.pl:    mov ah, 1
        shl ah, cl
        shr ah, 1
        mov al, 2
        out dx, ax
        mov di, bx
        shl di, 2
        add di, cx
        mov al, bl
        add al, cl
        mov [es:di], al
        mov [es:di + 8000], ax
        loop .pl
        mov ax, 0F02h
        out dx, ax
        mov di, 12000
        add di, bx
        mov al, bl
        mov cx, 100
        rep stosb
        mov ax, [es:12000]
        mov [es:12400 + bx], ah
        inc word [n]
        cmp word [n], 81
        jb modex
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

n       dw 0
r0      times 12 db 0
