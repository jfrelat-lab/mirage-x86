; miniexe.asm -- a small CGA "game" as an .EXE, for tools/recomp/game.mjs: what ALLEYCAT needed of the
; static recompiler, in a program that can be committed.
; nasm -f bin -o MINIEXE.EXE miniexe.asm
;   * an MZ executable: DOS's loader relocates its data segment (one fixup) and its stack's
;   * its pace from the BIOS's clock (INT 1Ah AH=0 polled), with no INT 8 handler of its own: the C
;     counts the BIOS's ticks itself (0040:006C), and a latch of the PIT's counter 0 read meanwhile
;   * the BIOS: INT 11h (the equipment word), the machine's model byte read at F000:FFFE, the
;     teletype (INT 10h AH=0Eh) in CGA mode 4
;   * flags as MIRAGE leaves them: a shift's AF read by LAHF, OF after a shift by CL above 1
;   * the 386 in real mode: a 32-bit address (67h), POP r/m32
;   * the x87 in a function of its own (the stack shared with its caller)

        section hdr start=0
        db 'MZ'
        dw FILESIZE % 512, (FILESIZE + 511) / 512
        dw 1                        ; one relocation
        dw 2                        ; the header: two paragraphs
        dw 40h, 0ffffh              ; min/max paragraphs past the image (the stack)
        dw DATASEG, STACKTOP        ; SS (relocated by the loader), SP
        dw 0, 0, 0                  ; checksum, IP, CS
        dw 1ch, 0                   ; the relocations' offset, overlay
        dw fix + 1, 0               ; the word of `mov ax, DATASEG`
        times 32 - ($ - $$) db 0

CODESIZE equ 400h                   ; the code, padded: its data segment follows at a known paragraph
DATASEG equ CODESIZE / 16
FILESIZE equ 32 + CODESIZE + DATASIZE
STACKTOP equ DATASIZE + 200h

        section text start=32 vstart=0
        jmp near init

; 3: the frame point (GAMES.miniexe.frameAt), once a tick of the BIOS's clock
frame:  inc byte [n]
        mov al, [n]
        mov [t], al
        shr byte [t], 1             ; AF as INC left it (MIRAGE keeps it)
        lahf
        mov [out + 0], ah
        mov cl, [n]
        and cl, 3
        inc cl
        mov ax, [val]
        shl ax, cl                  ; OF cleared past a count of 1
        pushf
        pop ax
        mov [out + 1], ah           ; OF
        call fcalc                  ; the x87 in a function of its own
        movzx ebx, byte [n]
        and bl, 15
        mov al, [ebx + tab]         ; a 32-bit address
        mov [out + 3], al
        push dword [val]
        pop dword [val2]            ; POP r/m32
        add word [val], 1357h
        mov al, 0                   ; the PIT's counter 0 latched and read: the clock's ticks stay the BIOS's
        out 43h, al
        in al, 40h
        mov [out + 4], al
        in al, 40h
        mov al, [model]
        mov [out + 5], al
        mov al, [equip]
        mov [out + 6], al
        mov al, [val2 + 2]
        mov [out + 7], al
        mov si, out
        mov di, [pos]
        mov cx, 8
        rep movsb
        add word [pos], 8
        and word [pos], 1fffh
.wait:  xor ah, ah                  ; the next tick of the BIOS's clock
        int 1ah
        cmp dx, [last]
        je .wait
        mov [last], dx
        jmp frame

; t = n * k (the x87 in a function of its own, its result on the shared stack's top)
fcalc:  fild word [n]
        fmul dword [k]
        fld st0
        fistp word [r]
        fstp st0
        mov al, [r]
        mov [out + 2], al
        times 50 nop                ; past what the function model inlines (x86c.mjs INLINE_MAX)
        ret

init:
fix:    mov ax, DATASEG
        mov ds, ax
        mov ax, 4
        int 10h
        int 11h
        mov [equip], ax
        push ds
        mov ax, 0f000h
        mov ds, ax
        mov al, [0fffeh]            ; the model byte
        pop ds
        mov [model], al
        mov si, msg
.say:   lodsb
        or al, al
        jz .said
        mov ah, 0eh
        mov bl, 3
        int 10h
        jmp .say
.said:  mov ax, 0b800h
        mov es, ax
        fninit
        xor ah, ah
        int 1ah
        mov [last], dx
        jmp frame
        times CODESIZE - ($ - $$) db 0

        section dat follows=text vstart=0
msg:    db 'MINIEXE', 13, 10, 'an .EXE', 0
tab:    db 3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3
k:      dd 2.75
val:    dd 12345678h
val2:   dd 0
n:      dw 0
t:      db 0
r:      dw 0
equip:  dw 0
model:  db 0
last:   dw 0
pos:    dw 0
out:    times 8 db 0
DATASIZE equ $ - msg
