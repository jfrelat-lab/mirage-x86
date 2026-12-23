; miniclos.asm -- code MIRAGE's profile never runs, for tools/recomp/game.mjs's static closure: the profile
; is taken with no key pressed, so every path behind a key is code it never ran.
; nasm -f bin -o MINICLOS.COM miniclos.asm
;   * a key: a Jcc's other side, a CALL to a function never entered, a loop and a JMP in it -- translated
;     from the bytes along those direct edges (the key counted in `keys`, its code summed in `sum`)
;   * 0, 1, 2, 3: a switch, a bound check then a jump through a table in CS, the third case a call
;     through a table in DS indexed by a masked count, the fourth a call through a pointer the code
;     stores constants to -- their targets read from the tables and the stores (tableTargets)
;   * q: the RET of the routine the frame point is in, to its caller -- a return address deeper on the
;     snapshot's stack than 32 words (its 40 words of locals), then a disk reset (INT 21h AH=0Dh, a game saving its scores), the BIOS's tick count set (INT 1Ah
;     AH=01h, a game putting back the clock it sped up), then the program's end by a function's RETF
;     to its PSP:0000 (INT 20h, Alley Cat's), never run either
;   * Esc: a jump into zeros -- not code, the C stops there naming it (exit 6)
;   * its own INT 9, never entered under the profile: the scancode kept, then chained to the vector it
;     replaced (PUSHF, CALL FAR [CS:old9]) -- the BIOS's INT 9, modelled
        org 100h
        mov ax, 3509h
        int 21h
        mov [old9], bx
        mov [old9+2], es
        mov dx, int9
        mov ax, 2509h
        int 21h
        mov word [hook], hookA
        mov ax, 4
        int 10h
        mov ax, 0B800h
        mov es, ax
        call run
quit:   mov ah, 0Dh
        int 21h
        mov ah, 1
        mov cx, 12h
        mov dx, 3456h
        int 1Ah
        call dosend                 ; the end the DOS 1 way: a RETF to the PSP's INT 20h

dosend: push cs                     ; (its own return address left under)
        xor ax, ax
        push ax
        retf

run:    sub sp, 80                  ; (locals: its caller's return address 40 words up)
main:   mov ah, 1                   ; the frame point: INT 16h's key check
        int 16h
        jz .idle
        xor ah, ah
        int 16h
        cmp al, 'q'
        je .leave
        cmp al, 27
        je zeros
        mov bl, al
        sub bl, '0'
        cmp bl, 3
        ja .other
        xor bh, bh
        shl bx, 1
        jmp [cs:jtab+bx]
.other: call count
        jmp main
.leave: add sp, 80
        ret
.idle:  inc word [ticks]
        mov di, [ticks]
        and di, 1FFFh
        mov al, [keys]
        stosb
        jmp main

; never entered under the profile: a function of its own, with a loop and a forward jump
count:  inc word [keys]
        xor ah, ah
        mov cx, 3
.add:   add [sum], ax
        loop .add
        test byte [keys], 1
        jz .even
        add word [sum], 1000h
        jmp .done
.even:  sub word [sum], 100h
.done:  ret

case0:  add word [sum], 1
        jmp main
case1:  add word [sum], 10h
        jmp main
case2:  inc word [calls]
        mov bx, [calls]
        and bx, 1
        shl bx, 1
        call [ctab+bx]
        jmp main
case3:  mov word [hook], hookB
        call [hook]
        jmp main
hookA:  ret
hookB:  add word [sum2], 10h
        ret
f0:     inc word [sum2]
        ret
f1:     add word [sum2], 2
        ret
jtab:   dw case0, case1, case2, case3
ctab:   dw f0, f1

int9:   push ax
        in al, 60h
        mov [cs:scan], al
        inc word [cs:scans]
        pop ax
        pushf
        call far [cs:old9]
        iret
old9:   dd 0

zeros:  times 16 db 0

ticks:  dw 0
keys:   dw 0
sum:    dw 0
sum2:   dw 0
calls:  dw 0
scan:   dw 0
scans:  dw 0
hook:   dw 0
