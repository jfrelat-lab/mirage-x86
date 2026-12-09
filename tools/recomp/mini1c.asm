; mini1c.asm -- a mode 13h intro whose pace comes from an INT 1Ch hook, for tools/recomp: the BIOS's
; INT 8 (MIRAGE's) calls the hook through its ROM routine, which saves the registers the hook clobbers.
; nasm -f bin -o MINI1C.COM mini1c.asm      (run.mjs and native.mjs assemble it: common.mjs introPath)
;   * INT 1Ch pointed into its own code (INT 21h AH=25h) before the first frame: the C is translated
;     from MIRAGE's snapshot there, the hook delivered at its loop heads (x86c.mjs via1c)
;   * the hook zeroes AX..DI without saving them: the ROM routine around it brings them back, and the
;     main line draws a red bar if SI or BP were lost
;   * the frame point: port 60h's poll (ESC leaves, the hook given back); the pace: the retrace at 3DAh
        org 100h
        mov ax, 13h
        int 10h
        mov ax, 351Ch
        int 21h
        mov [old], bx
        mov [old+2], es
        mov ax, 251Ch
        mov dx, hook
        int 21h
        push word 0A000h
        pop es
        mov si, 1234h
        mov bp, 5678h
frame:  in al, 60h
        dec al
        jz quit
        mov dx, 3DAh
.r1:    in al, dx
        test al, 8
        jnz .r1
.r2:    in al, dx
        test al, 8
        jz .r2
        mov al, [ticks]                 ; a band whose colour and row follow the ticks
        mov bl, al
        and bx, 63
        imul di, bx, 320
        mov cx, 320
        rep stosb
        mov al, 4                       ; red: a register the hook clobbered came back wrong
        cmp si, 1234h
        jne .bad
        cmp bp, 5678h
        jne .bad
        mov al, 2                       ; green
.bad:   mov di, 64 * 320
        mov cx, 320
        rep stosb
        jmp frame

quit:   push ds
        lds dx, [old]
        mov ax, 251Ch
        int 21h
        pop ds
        mov ax, 3
        int 10h
        ret

hook:   inc byte [cs:ticks]
        xor ax, ax
        xor bx, bx
        xor cx, cx
        xor dx, dx
        xor si, si
        xor di, di
        xor bp, bp
        iret

ticks:  db 0
old:    dd 0
