; testexe.asm — a program an Android application starts beside itself (src/android/process.js), in one segment: its entry
; hands main to bionic's __libc_init; main reads its input, says its argument, how many bytes it read and how many times
; it was run in the same memory, then leaves with 3.
;
;   nasm -f bin tools/android/testexe.asm -o testexe      (its bytes are in tools/test.js)
        bits    32
        org     0
        db      0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw      3, 3
        dd      1, start, phdr, 0, 0
        dw      52, 32, 2, 40, 0, 0
phdr:   dd      1, 0, 0, 0, end, end + 64, 7, 0x1000
        dd      2, dyn, dyn, dyn, dynend - dyn, dynend - dyn, 6, 4
str:    db      0
s1:     db      '__libc_init', 0
s2:     db      'read', 0
s3:     db      'printf', 0
s4:     db      'exit', 0
        align 4
sym:    times 4 dd 0
        dd      s1 - str, 0, 0, 0x12
        dd      s2 - str, 0, 0, 0x12
        dd      s3 - str, 0, 0, 0x12
        dd      s4 - str, 0, 0, 0x12
rels:   dd      ginit, 0x107, gread, 0x207, gprintf, 0x307, gexit, 0x407      ; JMP_SLOT
relend:
hash:   dd      1, 5, 0, 0, 0, 0, 0, 0
dyn:    dd      4, hash, 5, str, 6, sym, 10, sym - str, 11, 16, 17, rels, 18, relend - rels, 19, 8, 0, 0
dynend:
ginit:  dd      0
gread:  dd      0
gprintf: dd     0
gexit:  dd      0
runs:   dd      0
fmt:    db      '%s %d %d', 10, 0
        align 16
start:  mov     eax, esp
        call    .here
.here:  pop     ebx
        sub     ebx, .here
        push    0
        lea     ecx, [ebx + main]
        push    ecx
        push    0
        push    eax
        call    [ebx + ginit]
main:   push    ebx
        call    .here
.here:  pop     ebx
        sub     ebx, .here
        inc     dword [ebx + runs]
        push    64
        lea     eax, [ebx + end]
        push    eax
        push    0
        call    [ebx + gread]
        add     esp, 12
        push    dword [ebx + runs]
        push    eax
        mov     ecx, [esp + 20]                 ; argv, past what was pushed, ebx and the return address
        push    dword [ecx + 4]
        lea     eax, [ebx + fmt]
        push    eax
        call    [ebx + gprintf]
        add     esp, 16
        push    3
        call    [ebx + gexit]
end:
