; minifar.asm -- a small CGA "game" as an .EXE of several code segments, for tools/recomp/game.mjs: what
; the multi-segment games (Blues Brothers, Prince of Persia) need of the static recompiler.
; nasm -f bin -o MINIFAR.EXE minifar.asm
;   * three code segments and a data segment, relocated by DOS's loader
;   * far calls (CALL ptr16:16, CALL FAR [mem]), RETF and RETF imm16, a near call inside a far
;     function's segment, a far function calling another
;   * its INT 8 handler in a segment other than its entry's (INT 21h AH=25h), its pace from the ticks
;     it counts
; The frame point is the head of its main loop (GAMES.minifar.frameAt), in the entry's segment.

        section hdr start=0
        db 'MZ'
        dw FILESIZE % 512, (FILESIZE + 511) / 512
        dw 7                        ; relocations
        dw 4                        ; the header: four paragraphs
        dw 40h, 0ffffh
        dw DATASEG, STACKTOP        ; SS (relocated), SP
        dw 0, 0, 0                  ; checksum, IP, CS (the main segment, at 0)
        dw 1ch, 0
        dw fix1 + 1, 0              ; mov ax, DATASEG
        dw fix2 + 3, 0              ; call SEGB:drawb
        dw fix3 + 3, 0              ; call SEGC:farinc
        dw fix4 + 1, 0              ; mov dx, SEGB
        dw fix5 + 1, 0              ; mov ax, SEGC
        dw fix6 + 1, SEGB           ; segment B's mov ax, DATASEG
        dw fix7 + 3, SEGC           ; segment C's call SEGB:retimm
        times 64 - ($ - $$) db 0

SEGSIZE equ 100h                    ; each code segment padded to this: the next at a known paragraph
SEGB equ SEGSIZE / 16
SEGC equ 2 * SEGSIZE / 16
DATASEG equ 3 * SEGSIZE / 16
FILESIZE equ 64 + 3 * SEGSIZE + DATASIZE
STACKTOP equ DATASIZE + 200h

; ---- the main segment (CS at load) -----------------------------------------------------------------
        section main start=64 vstart=0
        jmp strict near init

; 3: the frame point (GAMES.minifar.frameAt), once a tick
frame:  mov ax, [ticks]
.wait:  cmp ax, [ticks]
        je .wait
        inc byte [n]
fix2:   call SEGB:drawb             ; a far call
        call far [fptr]             ; a far call through memory
fix3:   call SEGC:farinc            ; a third far function
        jmp frame

init:
fix1:   mov ax, DATASEG
        mov ds, ax
        mov ax, 4
        int 10h
        mov ax, 0b800h
        mov es, ax
        cld
fix5:   mov ax, SEGC
        mov [fptr + 2], ax
        push ds
fix4:   mov dx, SEGB
        mov ds, dx
        mov dx, isr8                ; DS:DX the handler, in segment B
        mov ax, 2508h
        int 21h
        pop ds
        jmp frame
        times SEGSIZE - ($ - $$) db 0

; ---- segment B: far functions and the timer's handler ---------------------------------------------
        section segb follows=main vstart=0
drawb:  call nearb                  ; a near call inside this segment
        mov al, [col]
        mov di, [pos]
        stosb
        retf

nearb:  mov al, [n]
        and al, 3
        mov ah, 55h
        mul ah
        mov [col], al
        ret

retimm: push bp                     ; a far function with an argument, dropped by RETF 2
        mov bp, sp
        mov ax, [bp + 6]
        add [pos], ax
        and word [pos], 1fffh
        pop bp
        retf 2

isr8:   push ax                     ; the timer's interrupt, in this segment
        push ds
fix6:   mov ax, DATASEG
        mov ds, ax
        inc word [ticks]
        mov al, 20h
        out 20h, al
        pop ds
        pop ax
        iret
        times SEGSIZE - ($ - $$) db 0

; ---- segment C: far functions, one calling another ------------------------------------------------
        section segc follows=segb vstart=0
farc:   mov al, [n]
        mov di, [pos]
        add di, 2000h
        stosb
        push word 7
fix7:   call SEGB:retimm            ; a far call from a far function
        retf

farinc: add word [pos], 3
        and word [pos], 1fffh
        retf
        times SEGSIZE - ($ - $$) db 0

        section dat follows=segc vstart=0
n:      dw 0
ticks:  dw 0
pos:    dw 0
col:    db 0
fptr:   dw farc, 0
DATASIZE equ $ - n
