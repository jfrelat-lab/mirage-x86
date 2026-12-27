; testlib.asm — a second Android library beside testso.asm's, which it needs: go() answers by setjmp and longjmp, EBX, ESI
; and EDI as they were, and links() the address of the other library's JNI_OnLoad.
;
;   nasm -f bin tools/android/testlib.asm -o testlib.so      (its bytes are in tools/test.js)
        bits    32
        org     0
        db      0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw      3, 3
        dd      1, 0, phdr, shdr, 0
        dw      52, 32, 2, 40, 1, 0
phdr:   dd      1, 0, 0, 0, end, end, 7, 0x1000
        dd      2, dyn, dyn, dyn, dynend - dyn, dynend - dyn, 6, 4
shdr:   dd      0, 11, 2, sym, sym, symend - sym, 0, 0, 4, 16

str:    db      0
s1:     db      'setjmp', 0
s2:     db      'longjmp', 0
s3:     db      'JNI_OnLoad', 0
s4:     db      'Java_a_1b_C_00024D_go', 0
s5:     db      'links', 0
s6:     db      'libtest.so', 0
sym:    times 4 dd 0
        dd      s1 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s2 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s3 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s4 - str, go, 0
        db      0x12, 0, 1, 0
        dd      s5 - str, links, 0
        db      0x12, 0, 1, 0
symend:
rels:   dd      gset, 0x107, gjump, 0x207, gload, 0x306
relend:
        align 4
dyn:    dd      1, s6 - str, 5, str, 6, sym, 17, rels, 18, relend - rels, 0, 0
dynend:
gset:   dd      0
gjump:  dd      0
gload:  dd      0

%macro  here 0
        call    %%n
%%n:    pop     ebx
        sub     ebx, %%n
%endmacro

go:     push    ebx
        push    esi
        push    edi
        here
        mov     esi, 1000
        mov     edi, 200
        lea     eax, [ebx + buf]
        push    eax
        call    [ebx + gset]
        add     esp, 4
        test    eax, eax
        jnz     .back
        xor     esi, esi
        xor     edi, edi
        call    deeper
.back:  add     eax, esi                        ; 7 + 1000 + 200
        add     eax, edi
        pop     edi
        pop     esi
        pop     ebx
        ret
deeper: sub     esp, 64
        push    7
        lea     eax, [ebx + buf]
        push    eax
        mov     ecx, [ebx + gjump]
        xor     ebx, ebx
        xor     ebp, ebp
        call    ecx
        hlt

links:  push    ebx
        here
        mov     eax, [ebx + gload]
        pop     ebx
        ret
        align 4
buf:    times 6 dd 0
end:
