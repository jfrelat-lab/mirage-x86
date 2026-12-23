; minisnd.asm -- the sound devices for tools/recomp (rc_sound.h): an intro-like program whose frames
; are paced by the beam, and which plays, a step every eighth frame (tools/recomp/sound.mjs holds what
; the C makes of it to MIRAGE's src/opl.js and src/audio.js):
;   * the OPL: set and keyed before the first frame, channel 0 an FM voice (vibrato, tremolo), channel 1 two operators added with a
;     waveform of their own (01h bit 5), a block and frequency change while it sounds, the second
;     bank's channel 9 with the OPL3's new mode (105h), rhythm mode's bass drum and hi-hat, key offs
;   * the PC speaker: channel 2 programmed (43h B6h before the first frame, 42h low then high) and gated by port 61h bits 0
;     and 1, its pitch changed while it sounds; then the cone driven directly, bit 1 toggled with the
;     gate off, at a rate of its own
; nasm -f bin -o minisnd.com minisnd.asm (common.mjs introPath)
        org 100h
        mov ax, 251Ch               ; a timer hook of its own (INT 21h AH=25h) before the first frame:
        mov dx, tick                ; the C starts from MIRAGE's snapshot there (common.mjs), and the
        int 21h                     ; sound's writes made before it are made again (rc_sound.h rc_sndPre)
        call f1                     ; -- the OPL's first voices set and keyed,
        mov al, 0B6h                ; channel 2's control word
        out 43h, al
        mov ax, 0013h
        int 10h
        mov dx, 3D4h                ; mode 13h tweaked: CRTC 13h (its offset) 20h, lines of 256 bytes
        mov ax, 2013h               ; (the window draws with the CRTC, from the snapshot on)
        out dx, ax
        push word 0A000h
        pop es
        xor bx, bx                  ; the frame number

frame:  in al, 60h                  ; the frame point
        cmp al, 1
        je quit
        mov dx, 3DAh                ; the beam paces it: the end of a retrace
.r1:    in al, dx
        test al, 8
        jnz .r1
.r2:    in al, dx
        test al, 8
        jz .r2
        mov di, bx                  ; a stripe a frame
        shl di, 6
        mov cx, 32
        mov al, bl
        rep stosb
        test bl, 7                  ; the writes of every eighth frame, if it has any (a 32-step
        jnz .next                   ; score of 3.6 s at 70 frames a second)
        mov si, bx
        shr si, 2
        cmp bx, 32 * 8
        jae .next
        call [actions + si]
.next:  inc bx
        jmp frame

quit:   in al, 61h
        and al, 0FCh
        out 61h, al
        mov ax, 0003h
        int 10h
        mov ax, 4C00h
        int 21h

none:   ret
tick:   iret

; opl: AL the register, AH the value (bank 0); oplb: the same in bank 1
opl:    push dx
        push cx
        mov dx, 388h
        out dx, al
        mov cx, 6
.d1:    in al, dx
        loop .d1
        inc dx
        mov al, ah
        out dx, al
        mov cx, 35
        dec dx
.d2:    in al, dx
        loop .d2
        pop cx
        pop dx
        ret
oplb:   push dx
        push cx
        mov dx, 38Ah
        out dx, al
        inc dx
        mov al, ah
        out dx, al
        pop cx
        pop dx
        ret
; a table of AL/AH pairs at SI, CX of them
opls:   lodsw
        call opl
        loop opls
        ret

f1:     mov si, init
        mov cx, (init_end - init) / 2
        jmp opls
f4:     mov ax, 32A0h               ; channel 1: frequency, then key on
        call opl
        mov ax, 2DB1h
        jmp opl
f7:     mov ax, 1356                ; 880 Hz
        out 42h, al
        mov al, ah
        out 42h, al
        in al, 61h
        or al, 3
        out 61h, al
        ret
f10:    mov ax, 2034                ; 587 Hz, while it sounds
        out 42h, al
        mov al, ah
        out 42h, al
        mov ax, 39B1h               ; channel 1 a block up
        jmp opl
f13:    in al, 61h                  ; the speaker off; channel 0 off
        and al, 0FCh
        out 61h, al
        mov ax, 11B0h
        jmp opl
f15:    mov ax, 0105h               ; the OPL3: new mode, channel 9 of the second bank
        call oplb
        mov si, bank1
        mov cx, (bank1_end - bank1) / 2
.b:     lodsw
        call oplb
        loop .b
        ret
f18:    mov cx, 300                 ; the cone driven directly: bit 1 toggled, the gate off
        in al, 61h
        and al, 0FCh
.t:     xor al, 2
        out 61h, al
        push cx
        mov cx, 40
.w:     loop .w
        pop cx
        loop .t
        and al, 0FCh
        out 61h, al
        ret
f21:    mov si, drums
        mov cx, (drums_end - drums) / 2
        jmp opls
f24:    mov ax, 20BDh               ; the drums' keys off, rhythm mode kept
        call opl
        mov ax, 0DB1h               ; channel 1 off
        jmp opl
f27:    mov ax, 00BDh               ; everything off
        call opl
        mov ax, 0005h               ; bank 1 back to OPL2: 105h = 0
        jmp oplb

actions: dw none, none, none, none, f4, none, none, f7, none, none, f10, none, none, f13, none, f15
         dw none, none, f18, none, none, f21, none, none, f24, none, none, f27, none, none, none, none

init:   db 01h, 20h                 ; waveform select on
        db 20h, 0E1h, 23h, 0C1h     ; channel 0: AM, vibrato, sustain, KSR; multipliers 1
        db 40h, 1Fh, 43h, 00h       ; modulator's level, carrier full
        db 60h, 0F2h, 63h, 0F3h     ; attack, decay
        db 80h, 54h, 83h, 46h       ; sustain, release
        db 0C0h, 06h                ; feedback 3, FM
        db 0BDh, 0C0h               ; deep tremolo and vibrato
        db 0A0h, 6Bh, 0B0h, 31h     ; 440 Hz-ish, block 4, key on
        db 21h, 02h, 24h, 01h       ; channel 1: multipliers 2 and 1
        db 41h, 08h, 44h, 04h
        db 61h, 0C4h, 64h, 0A5h
        db 81h, 25h, 84h, 37h
        db 0E1h, 01h, 0E4h, 02h     ; waveforms 1 and 2
        db 0C1h, 01h                ; additive
init_end:
bank1:  db 20h, 01h, 23h, 01h       ; channel 9 (bank 1, channel 0)
        db 40h, 10h, 43h, 00h
        db 60h, 0F0h, 63h, 0F0h
        db 80h, 77h, 83h, 77h
        db 0E3h, 05h                ; an OPL3 waveform (5)
        db 0C0h, 31h                ; left and right, additive
        db 0A0h, 81h, 0B0h, 2Ah     ; key on
bank1_end:
drums:  db 30h, 01h, 33h, 01h       ; bass drum (channel 6: operators 12, 15)
        db 50h, 00h, 53h, 00h
        db 70h, 0F6h, 73h, 0F6h
        db 90h, 33h, 93h, 33h
        db 0A6h, 41h, 0B6h, 09h
        db 51h, 00h, 71h, 0F8h, 91h, 0A5h   ; hi-hat (operator 13)
        db 0A7h, 0F0h, 0B7h, 0Ah
        db 0BDh, 31h                ; rhythm mode: bass drum and hi-hat
drums_end:
