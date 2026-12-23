; minisnap.asm -- a "game" for tools/recomp/game.mjs (video 'vga', frames at `frame`: GAMES frameAt)
; whose snapshot is hard to place: what Duke Nukem, Ski or Die and Dangerous Dave needed of it.
; nasm -f bin -o MINISNAP.COM minisnap.asm; DRV.BIN beside it (game.mjs `data`): a far routine.
;   * it waits on the BIOS's clock (INT 1Ah, then 0040:006C), copies its body to CS+1000h and runs it
;     there; the body hooks INT 1Ch: the BIOS's ticks from the start, then its hook called from them
;   * the body's only port reads and DOS calls are in a far procedure of another segment, whose locals
;     are past 64 bytes and which moves SP by single bytes, and in the hook: the snapshot is at the
;     first of them outside the hook, settled to where the fewest return addresses, near and far, are
;     on the stack -- the body's loop
;   * a routine read from DRV.BIN, then called: the snapshot is taken again once it is in memory
;   * INT 21h AH=62h, 2Ch, 2Ah, a DIV whose flags are read, PIT channel 2 and port 61h read back
        org 100h
start:  mov ah, 0                   ; the BIOS's clock, once by INT 1Ah
        int 1Ah
        mov es, [zero]
.t1:    mov ax, [es:46Ch]           ; then two ticks of it in memory
        cmp ax, dx
        je .t1
        mov dx, ax
.t2:    cmp ax, [es:46Ch]
        je .t2
        mov ax, cs                  ; the body to CS+1000h:0000, the far procedure to CS+2000h:0000
        add ax, 1000h
        mov es, ax
        mov [body_at + 2], ax
        mov si, body
        xor di, di
        mov cx, body_end - body
        cld
        rep movsb
        mov ax, cs
        add ax, 2000h
        mov es, ax
        mov [far_at + 2], ax
        mov si, farp
        xor di, di
        mov cx, farp_end - farp
        rep movsb
        mov ax, cs
        add ax, 3000h
        mov [drv_at + 2], ax
        mov ax, 0013h
        int 10h
        jmp far [body_at]

; INT 1Ch, from the BIOS's INT 8: a count, and a read of port 61h.
hook:   push ax
        inc word [cs:ticks]
        in al, 61h
        pop ax
        iret

; The body, at CS+1000h:0000. DS the program's segment. `frame` is a frame (GAMES frameAt 40).
body:   times 40 nop                ; (code it wrote, run: game.mjs's snapshot is after it)
frame:  call far [far_at]           ; its DOS calls and port reads
        cmp byte [loaded], 0
        jne .run
        mov byte [loaded], 1        ; once: INT 1Ch, and DRV.BIN
        mov dx, hook
        mov ax, 251Ch
        int 21h
        mov dx, drvname
        mov ax, 3D00h
        int 21h
        mov bx, ax
        push ds
        mov ds, [drv_at + 2]
        xor dx, dx
        mov cx, 64
        mov ah, 3Fh
        int 21h
        pop ds
        mov ah, 3Eh
        int 21h
.run:   mov ax, 0A000h
        mov es, ax
        mov di, [n]
        shl di, 5
        call far [drv_at]           ; its routine: adds to [es:di+20]
        mov ax, [ticks]             ; a tick: the hook's port read first
.tick:  cmp ax, [ticks]
        je .tick
        stosw
        mov si, results
        mov cx, 14
        rep movsb
        mov ax, [n]                 ; a DIV, its flags read after it
        mov bl, 7
        stc
        div bl
        sbb al, al
        stosb
        inc word [n]
        cmp word [n], 41
        jb frame
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h
body_end:

; The far procedure, at CS+2000h:0000: 140 bytes of locals, SP moved by bytes, DOS and the ports.
farp:   push bp
        mov bp, sp
        sub sp, 140
        dec sp
        dec sp
        mov ah, 62h
        int 21h
        mov [results], bx
        mov ah, 2Ch
        int 21h
        mov [results + 2], cx
        mov [results + 4], dx
        mov ah, 2Ah
        int 21h
        mov [results + 6], al
        mov [results + 7], cx
        mov [results + 9], dx
        mov dx, 201h                ; no joystick
        in al, dx
        mov [bp - 2], al
        mov al, 0B6h                ; channel 2, LSB then MSB, mode 3
        out 43h, al
        mov al, 34h
        out 42h, al
        mov al, 12h
        out 42h, al
        in al, 61h
        mov [results + 11], al
        or al, 1
        out 61h, al
        in al, 42h
        mov ah, al
        in al, 42h
        mov [results + 12], ax
        inc sp
        inc sp
        mov sp, bp
        pop bp
        retf
farp_end:

zero    dw 0
body_at dw 0, 0
far_at  dw 0, 0
drv_at  dw 0, 0
ticks   dw 0
n       dw 1
loaded  db 0
results times 14 db 0
drvname db 'DRV.BIN', 0
