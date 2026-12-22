; minitick.asm -- a "game" for tools/recomp/game.mjs (video 'vga') whose timer is its own before its
; code is in place: what Commander Keen 3 needed of the static recompiler, in a program that can be
; committed. nasm -f bin -o MINITICK.COM minitick.asm
;   * INT 8 hooked first, two of its ticks waited for, then the body copied to another segment and
;     run there (an unpacker's, a loader's work): the snapshot is taken after that, with the ticks
;     delivered before it wherever the code is (game.mjs, oracle.mjs delivery `pre`), and the C's
;     code keys are the new segment's
;   * the handler chains to the BIOS's INT 8 by PUSHF and a far call through the vector it saved
;   * a function called near that returns far, its CS pushed under its return address by itself
;   * INT 21h AX=4300h on a file that is there and on one that is not
;   * frames of mode 13h at each read of port 60h: the handler's count, the BIOS's clock, the answers
        org 100h
start:  mov ax, 3508h               ; the BIOS's INT 8, kept
        int 21h
        mov [old8], bx
        mov [old8 + 2], es
        mov dx, tick                ; ours in its place
        mov ax, 2508h
        int 21h
.two:   cmp word [ticks], 2         ; two ticks before anything else: no frame point without them
        jb .two
        mov ax, cs                  ; the body to CS+1000h:0000, then run there
        add ax, 1000h
        mov es, ax
        mov [body_at + 2], ax
        mov si, body
        xor di, di
        mov cx, body_end - body
        cld
        rep movsb
        jmp far [body_at]

; The timer's handler: a count of its own, then the BIOS's (0040:006C, the EOI) through the saved vector.
tick:   push ax
        inc word [cs:ticks]
        pushf
        call far [cs:old8]
        pop ax
        iret

; The body, run at CS+1000h:0000. DS stays the program's segment (its data below); its jumps and calls
; are relative.
body:   mov ax, 0013h
        int 10h
        mov ax, 0A000h
        mov es, ax
        mov word [n], 1
frame:  in al, 60h                  ; the frame point
        mov di, [n]
        shl di, 3
        mov ax, [ticks]
        stosw
        push ds
        mov ax, 40h
        mov ds, ax
        mov ax, [6Ch]
        pop ds
        stosw
        mov dx, fname               ; the attributes of a file that is there, and of one that is not
        mov ax, 4300h
        int 21h
        mov [a_cx], cx
        sbb ax, ax
        mov [a_cf], ax
        mov dx, nofile
        mov ax, 4300h
        int 21h
        mov [b_ax], ax
        sbb ax, ax
        mov [b_cf], ax
        push 1234h                  ; a word above the return address, not CS
        call farret
        pop bx
        mov ax, [a_cx]
        stosb
        mov al, [a_cf]
        add al, [b_cf]
        add al, [b_ax]
        stosb
        mov cx, 30000               ; a while between two frames: ticks come in it
.wait:  loop .wait
        inc word [n]
        cmp word [n], 61
        jb frame
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

; Called near, returns far: its return address popped, CS pushed under it.
farret: pop ax
        push cs
        push ax
%rep 20                             ; (too long to be inlined: a C function of its own)
        add byte [es:di], 3
%endrep
        retf
body_end:

body_at dw 0, 0
old8    dw 0, 0
ticks   dw 0
n       dw 0
a_cx    dw 0
a_cf    dw 0
b_ax    dw 0
b_cf    dw 0
fname   db 'MINITICK.COM', 0
nofile  db 'NOFILE.XYZ', 0
