; minisrch.asm -- a small CGA maze for tools/recomp/search.mjs: a runner moved a cell a key (the arrows)
; over three rows, traps that end the run, a goal past them. Straight on, row 0's trap; the way is
; down to row 1, then row 2, then up at the goal's column. Its profile presses no key: the moves are
; the static closure's code, the search's to reach. nasm -f bin -o MINISRCH.COM minisrch.asm
;   * a frame point at each INT 16h AH=01h, the pace from the beam (3DAh)
;   * its state copied each frame to 7000:0000 for the observer (goals/minisrch.mjs): x, y, dead,
;     won, the frame count (a word)
        org 100h
start:  mov ax, 0004h
        int 10h
        mov ax, 0B800h
        mov es, ax
        cld

frame:  mov dx, 3DAh
.wait:  in al, dx
        test al, 8
        jz .wait
        mov ah, 1
        int 16h
        jz .shown
        xor ah, ah
        int 16h
        cmp byte [dead], 0          ; a trap or the goal: the keys do nothing more
        jne .shown
        cmp byte [won], 0
        jne .shown
        cmp ah, 4Dh
        je .right
        cmp ah, 4Bh
        je .left
        cmp ah, 48h
        je .up
        cmp ah, 50h
        je .down
        jmp .shown
.right: cmp byte [x], 19
        je .moved
        inc byte [x]
        jmp .moved
.left:  cmp byte [x], 0
        je .moved
        dec byte [x]
        jmp .moved
.up:    cmp byte [y], 0
        je .moved
        dec byte [y]
        jmp .moved
.down:  cmp byte [y], 2
        je .moved
        inc byte [y]
.moved: call cell
        cmp al, 'T'
        jne .notrap
        mov byte [dead], 1
.notrap:
        cmp al, 'G'
        jne .shown
        mov byte [won], 1
.shown: inc word [count]
        call draw
        call publish
        jmp frame

; AL: the map's cell under the runner
cell:   mov al, [y]
        mov bl, 20
        mul bl
        add al, [x]
        xor ah, ah
        mov bx, ax
        mov al, [map+bx]
        ret

; the runner a 2-byte mark at its cell (row y*8 lines down, x*2 bytes across), coloured by its state
draw:   mov al, [y]
        mov bl, 8
        mul bl
        shr ax, 1
        mov bx, 80
        mul bx
        mov di, ax
        mov al, [x]
        xor ah, ah
        shl ax, 1
        add di, ax
        mov al, 55h
        cmp byte [dead], 0
        je .alive
        mov al, 0AAh
.alive: cmp byte [won], 0
        je .put
        mov al, 0FFh
.put:   mov ah, [count]
        and ah, 0Fh
        or ah, al
        mov [es:di], ax
        ret

publish:
        push es
        mov ax, 7000h
        mov es, ax
        xor di, di
        mov al, [x]
        stosb
        mov al, [y]
        stosb
        mov al, [dead]
        stosb
        mov al, [won]
        stosb
        mov ax, [count]
        stosw
        pop es
        ret

map:    db '.........T.........G'
        db '.............T......'
        db '....................'
x:      db 0
y:      db 0
dead:   db 0
won:    db 0
count:  dw 0
