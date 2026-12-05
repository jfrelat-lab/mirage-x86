; minigame.asm -- a small CGA "game" for tools/recomp/game.mjs: what Lode Runner needed of the static
; recompiler, in a program that can be committed. nasm -f bin -o MINIGAME.COM minigame.asm
;   * a jump table (jmp [bx+table]) whose targets come from MIRAGE's profile
;   * functions that call functions (the function model; `draw` is not a leaf, `cell` is)
;   * DOS files: open, seek, read, close MINI.DAT; open a file that is not there and branch on CF
;   * INT 10h in CGA mode 4: AH=00h, AH=0Bh (background, palette), AH=02h and AH=09h (glyphs)
;   * the pace from the beam (3DAh) and a frame point at each INT 16h AH=01h
;   * a key path never taken (no key is pressed): a stop, not a branch the C structures around
        org 100h
start:  mov ax, 0004h
        int 10h
        mov ax, 0B00h
        mov bx, 0001h
        int 10h
        mov ax, 0B00h
        mov bx, 0101h
        int 10h
        mov dx, fname
        mov ax, 3D00h
        int 21h
        jc .nofile
        mov [handle], ax
        mov bx, ax
        mov ax, 4200h
        xor cx, cx
        mov dx, 4
        int 21h
        mov ah, 3Fh
        mov bx, [handle]
        mov cx, 16
        mov dx, buf
        int 21h
        mov ah, 3Eh
        mov bx, [handle]
        int 21h
.nofile:
        mov dx, missing
        mov ax, 3D00h
        int 21h
        sbb al, al
        mov [miss], al
        mov ax, 0B800h
        mov es, ax
        cld

frame:  mov dx, 3DAh
.wait:  in al, dx
        test al, 8
        jz .wait
        mov ah, 1
        int 16h
        jz .nokey
        mov ah, 0
        int 16h
        cmp al, 27
        je quit
        mov ax, 0B00h
        mov bx, 0100h
        int 10h
.nokey: inc word [count]
        mov bx, [count]
        and bx, 3
        shl bx, 1
        jmp [bx+table]

h0:     mov al, [buf]
        call draw
        jmp frame
h1:     mov al, [buf+1]
        call draw
        call text
        jmp frame
h2:     mov al, [miss]
        xor al, [buf+2]
        call draw
        jmp frame
h3:     call draw2
        jmp frame

quit:   mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

; draw: 40 bytes of AL (turned by the frame count) at a place that moves; not a leaf (it calls cell)
draw:   push ax
        mov ax, [count]
        mov cx, 37
        mul cx
        xor dx, dx
        mov cx, 8000
        div cx
        mov di, dx
        and di, 0FFFEh
        pop ax
        xor al, [count]
        mov cx, 20
.l:     call cell
        loop .l
        ret

; cell: a word of AL and its complement (a leaf: inlined)
cell:   mov ah, al
        not ah
        stosw
        ret

; draw2: draw from the second bank, through draw
draw2:  mov al, [count]
        add al, [buf+3]
        push word [count]
        add word [count], 4000/37
        call draw
        pop word [count]
        ret

; text: a glyph through the BIOS at a place and in a colour that move
text:   mov ax, [count]
        xor dx, dx
        mov cx, 25
        div cx
        mov dh, dl
        mov ax, [count]
        and ax, 31
        mov dl, al
        mov ah, 02h
        xor bh, bh
        int 10h
        mov ax, [count]
        xor dx, dx
        mov cx, 26
        div cx
        mov al, dl
        add al, 'A'
        mov bl, byte [count]
        and bl, 3
        or bl, 1
        mov cx, 1
        mov ah, 09h
        int 10h
        ret

table:  dw h0, h1, h2, h3
fname:  db 'MINI.DAT', 0
missing: db 'NOFILE.DAT', 0
handle: dw 0
count:  dw 0
miss:   db 0
buf:    times 16 db 0
