; testso.asm — an Android library as src/android loads one, in one segment: a constructor, JNI_OnLoad (GetEnv, FindClass,
; RegisterNatives), and its native method frame(int, double, boolean), which counts, formats its arguments with bionic's
; sprintf, calls OpenGL ES's glOrthof, folds a sum with SSSE3's PHADDD and calls the application's static say(String, int).
;
;   nasm -f bin tools/android/testso.asm -o testso.so      (its bytes are in tools/test.js)
        bits    32
        org     0
        db      0x7f, 'ELF', 1, 1, 1
        times 9 db 0
        dw      3, 3
        dd      1, 0, phdr, shdr, 0
        dw      52, 32, 2, 40, 1, 0
phdr:   dd      1, 0, 0, 0, end, end + 64, 7, 0x1000
        dd      2, dyn, dyn, dyn, dynend - dyn, dynend - dyn, 6, 4
shdr:   dd      0, 11, 2, sym, sym, symend - sym, 0, 0, 4, 16       ; .dynsym, for its exports

str:    db      0
s1:     db      'sprintf', 0
s2:     db      'strlen', 0
s3:     db      'glOrthof', 0
s4:     db      'JNI_OnLoad', 0
sym:    times 4 dd 0
        dd      s1 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s2 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s3 - str, 0, 0
        db      0x12, 0, 0, 0
        dd      s4 - str, onload, 0
        db      0x12, 0, 1, 0
symend:
rels:   dd      methods, 8, methods + 4, 8, methods + 8, 8, inits, 8          ; R_386_RELATIVE
        dd      gsprintf, 0x107, gstrlen, 0x206, gortho, 0x301                ; JMP_SLOT, GLOB_DAT, 32
relend:
        align 4
dyn:    dd      5, str, 6, sym, 17, rels, 18, relend - rels, 25, inits, 27, 4, 0, 0
dynend:
inits:  dd      init
methods: dd     mname, msig, frame
gsprintf: dd    0
gstrlen: dd     0
gortho: dd      0
mname:  db      'frame', 0
msig:   db      '(IDZ)I', 0
class:  db      'Test', 0
say:    db      'say', 0
saysig: db      '(Ljava/lang/String;I)V', 0
fmt:    db      '%03d|%.2f|%d', 0
        align 16
four:   dd      1, 2, 30, 40

%macro  here 0
        call    %%n
%%n:    pop     ebx
        sub     ebx, %%n
%endmacro

init:   push    ebx
        here
        mov     dword [ebx + count], 40
        pop     ebx
        ret

onload: push    ebx
        push    esi
        here
        mov     eax, [esp + 12]                 ; the JavaVM
        mov     ecx, [eax]
        push    0x10006
        lea     edx, [ebx + env]
        push    edx
        push    eax
        call    [ecx + 4 * 6]
        add     esp, 12
        mov     esi, [ebx + env]
        lea     eax, [ebx + class]
        push    eax
        push    esi
        mov     ecx, [esi]
        call    [ecx + 4 * 6]
        add     esp, 8
        push    1
        lea     edx, [ebx + methods]
        push    edx
        push    eax
        push    esi
        mov     ecx, [esi]
        call    [ecx + 4 * 215]
        add     esp, 16
        mov     eax, 0x10006
        pop     esi
        pop     ebx
        ret

frame:  push    ebx                             ; (env, class, int, double, boolean)
        push    esi
        push    edi
        here
        inc     dword [ebx + count]
        push    dword [esp + 36]                ; the boolean
        push    dword [esp + 36]                ; the double, two words
        push    dword [esp + 36]
        push    dword [esp + 36]                ; the int
        lea     eax, [ebx + fmt]
        push    eax
        lea     eax, [ebx + buf]
        push    eax
        call    [ebx + gsprintf]
        add     esp, 24
        push    0x40800000                      ; glOrthof(0, 1, 2, 3, -1, 4)
        push    0xbf800000
        push    0x40400000
        push    0x40000000
        push    0x3f800000
        push    0
        call    [ebx + gortho]
        add     esp, 24
        movups  xmm0, [ebx + four]
        phaddd  xmm0, xmm0
        phaddd  xmm0, xmm0
        movd    edi, xmm0                       ; 73
        lea     eax, [ebx + buf]
        push    eax
        call    [ebx + gstrlen]
        add     esp, 4
        add     edi, eax
        mov     esi, [ebx + env]
        lea     eax, [ebx + saysig]
        push    eax
        lea     eax, [ebx + say]
        push    eax
        push    dword [esp + 28]                ; the class
        push    esi
        mov     ecx, [esi]
        call    [ecx + 4 * 113]                 ; GetStaticMethodID
        add     esp, 16
        push    edi                             ; say's second argument
        push    eax                             ; kept: the method
        lea     eax, [ebx + buf]
        push    eax
        push    esi
        mov     ecx, [esi]
        call    [ecx + 4 * 167]                 ; NewStringUTF
        add     esp, 8
        pop     edx
        push    eax
        push    edx
        push    dword [esp + 32]
        push    esi
        mov     ecx, [esi]
        call    [ecx + 4 * 141]                 ; CallStaticVoidMethod(env, class, say, text, n)
        add     esp, 20
        mov     eax, [ebx + count]
        pop     edi
        pop     esi
        pop     ebx
        ret
        align 4
end:
count   equ     end                             ; .bss
env     equ     end + 4
buf     equ     end + 8
