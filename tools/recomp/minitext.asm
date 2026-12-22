; minitext.asm -- a text-mode program for tools/recomp that waits for its keys, played from
; keys/minitext.json (suite.mjs KEYED). nasm -f bin -o minitext.com minitext.asm (common.mjs introPath)
;   * its frame: B800's text (oracle.mjs textFrame), written by the BIOS's services in mode 3 -- the
;     cursor's shape (AH=01h, 03h), the teletype (0Eh), a character and attribute (09h, 0Ah), a string
;     with its attributes (13h), a window scrolled up and down (06h, 07h), a cell read back (08h) --
;     and by DOS's output (AH=02h, 09h), in the BIOS's attribute
;   * INT 16h AH=00h with no key yet: MIRAGE blocks until the script's next key; a frame point there
;   * INT 33h with no mouse driver: a bare IRET in MIRAGE's ROM (x86c.mjs platform.iret)
;   * the x87's packed BCD: FBSTP of a count kept in the x87, FBLD back, its digits printed
        org 100h
        mov ax, 3
        int 10h
        xor ax, ax                      ; a mouse? (none: AX comes back as it went)
        int 33h
        mov [mouse], ax
        mov cx, 0B0Ch                   ; the cursor's shape, and read back with its place
        mov ah, 1
        int 10h
        mov ah, 3
        int 10h
        mov [shape], cx
        mov dx, hello
        mov ah, 9
        int 21h
        mov dl, '!'
        mov ah, 2
        int 21h
        mov ax, 1301h                   ; a string at row 3, column 10, in attribute 1Eh
        mov bx, 001Eh
        mov cx, hello.n
        mov dx, 030Ah
        push cs
        pop es
        mov bp, hello
        int 10h
        mov ax, 1302h                   ; a string of character and attribute pairs at row 5
        mov cx, 3
        mov dx, 0500h
        mov bp, pairs
        int 10h
        finit
        fild word [count]
key:    mov ah, 0                       ; wait for a key (a frame point)
        int 16h
        cmp al, 27
        je quit
        mov [last], al
        mov ah, 0Eh                     ; echo it on the teletype
        int 10h
        mov ax, 0941h + 0               ; 'A' x3 in attribute 4Fh at the cursor
        mov bx, 004Fh
        mov cx, 3
        int 10h
        mov ax, 0A2Ah                   ; '*' x2, the attributes kept
        mov cx, 2
        int 10h
        mov ah, 8                       ; read the cell back, and write its attribute at the top right
        int 10h
        mov [cell], ax
        push ds
        push word 0B800h
        pop ds
        mov [158], ah
        mov [156], al
        pop ds
        fld1                            ; the count, in the x87, up by one; FBSTP, FBLD
        faddp st1, st0
        fld st0
        fbstp [bcd]
        fbld [bcd]
        fstp st0
        mov al, [bcd]                   ; its two lowest digits on the teletype
        shr al, 4
        add al, '0'
        mov ah, 0Eh
        int 10h
        mov al, [bcd]
        and al, 0Fh
        add al, '0'
        mov ah, 0Eh
        int 10h
        mov al, [last]
        test al, 1
        jz .down
        mov ax, 0601h                   ; a window scrolled up a row, the blank in 2Fh
        mov bh, 2Fh
        mov cx, 0805h
        mov dx, 0C30h
        int 10h
        jmp .crlf
.down:  mov ax, 0702h                   ; or down two
        mov bh, 71h
        mov cx, 0905h
        mov dx, 0E28h
        int 10h
.crlf:  mov dx, crlf
        mov ah, 9
        int 21h
        jmp key
quit:   mov ax, 4C00h
        int 21h

hello:  db 'minitext', 13, 10, '$'
.n      equ $ - hello - 1
pairs:  db 'X', 1Ch, 'Y', 2Dh, 'Z', 3Eh
crlf:   db 13, 10, '$'
count:  dw 97
mouse:  dw 0
shape:  dw 0
cell:   dw 0
last:   db 0
bcd:    times 10 db 0
