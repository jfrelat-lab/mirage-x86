; minihook.asm -- a "game" for tools/recomp/game.mjs (video 'vga') that hooks its timer after its
; code is in place and after the snapshot, from another segment than its entry's: what Dangerous Dave
; needed -- the oracle's delivery points keyed from the segment the C runs in.
; nasm -f bin -o MINIHOOK.COM minihook.asm
        org 100h
start:  mov ax, cs                  ; the body to CS+1000h:0000, then run there
        add ax, 1000h
        mov es, ax
        mov [body_at + 2], ax
        mov si, body
        xor di, di
        mov cx, body_end - body
        cld
        rep movsb
        mov ax, 0013h
        int 10h
        jmp far [body_at]

; The body, at CS+1000h:0000 (its handler too). DS the program's segment.
body:   times 40 nop                ; (code it wrote, run: game.mjs's snapshot is after it)
        mov ax, 0A000h
        mov es, ax
frame:  in al, 60h                  ; the frame point
        cmp byte [hooked], 0
        jne .run
        mov byte [hooked], 1        ; INT 8 ours, once, after the first frame point
        push ds
        mov ax, cs
        mov ds, ax
        mov dx, tick - body
        mov ax, 2508h
        int 21h
        pop ds
.run:   mov di, [n]
        shl di, 1
        mov ax, [ticks]
        stosw
        mov cx, 30000               ; a while: ticks come in it
.wait:  loop .wait
        inc word [n]
        cmp word [n], 41
        jb frame
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h
tick:   push ax                     ; INT 8: a count and the EOI
        inc word [ticks]
        mov al, 20h
        out 20h, al
        pop ax
        iret
body_end:

body_at dw 0, 0
hooked  db 0
n       dw 0
ticks   dw 0
