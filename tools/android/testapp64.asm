; testapp64.asm — testso.asm's application library for x86-64, as src/android starts one from lib/x86_64 (arch.js's
; arch64): a constructor, JNI_OnLoad (GetEnv, FindClass, RegisterNatives with 24-byte entries), and its native method
; frame(int, double, boolean), which counts, formats its arguments with bionic's sprintf (the double in XMM0, AL its
; count), calls OpenGL ES's glOrthof (six floats in XMM0-5), folds a sum with SSSE3's PHADDD and calls the application's
; static say(String, int) through CallStaticVoidMethod's `...`.
;
;   nasm -f bin tools/android/testapp64.asm -o testapp64.so      (its bytes are in tools/test.js)
bits 64
default rel
org 0
ehdr:   db 0x7f, 'ELF', 2, 1, 1, 0
        times 8 db 0
        dw 3, 62                          ; ET_DYN, x86-64
        dd 1
        dq 0, phdr - ehdr, shdr - ehdr    ; e_entry, e_phoff, e_shoff
        dd 0
        dw 64, 56, 2, 64, 2, 0            ; ehsize, phentsize, phnum, shentsize, shnum, shstrndx
phdr:   dd 1, 7                           ; PT_LOAD, RWX, its .bss after the file
        dq 0, 0, 0, end - ehdr, end - ehdr + 64, 0x1000
        dd 2, 6                           ; PT_DYNAMIC
        dq dynamic, dynamic, dynamic, dynend - dynamic, dynend - dynamic, 8
dynamic:
        dq 5, strtab, 6, symtab, 10, strend - strtab, 11, 24
        dq 7, rela, 8, relaend - rela, 9, 24
        dq 23, jmprel, 2, jmpend - jmprel
        dq 25, initarr, 27, 8
        dq 0, 0
dynend:
strtab: db 0
s1:     equ $ - strtab
        db 'sprintf', 0
s2:     equ $ - strtab
        db 'strlen', 0
s3:     equ $ - strtab
        db 'glOrthof', 0
s4:     equ $ - strtab
        db 'JNI_OnLoad', 0
strend:
        align 8, db 0
symtab: times 24 db 0
        dd s1
        db 0x12, 0
        dw 0
        dq 0, 0
        dd s2
        db 0x12, 0
        dw 0
        dq 0, 0
        dd s3
        db 0x12, 0
        dw 0
        dq 0, 0
        dd s4
        db 0x12, 0
        dw 1
        dq onload, 0
symend:
rela:   dq methods, 8, mname              ; R_X86_64_RELATIVE: the method's name, signature and function
        dq methods + 8, 8, msig
        dq methods + 16, 8, frame
        dq initarr, 8, init               ; the constructor
        dq gstrlen, (2 << 32) | 6, 0      ; R_X86_64_GLOB_DAT strlen
        dq gortho, (3 << 32) | 1, 0       ; R_X86_64_64 glOrthof
relaend:
jmprel: dq gsprintf, (1 << 32) | 7, 0     ; R_X86_64_JUMP_SLOT sprintf
jmpend:
        align 8, db 0
initarr: dq 0
methods: dq 0, 0, 0
gsprintf: dq 0
gstrlen: dq 0
gortho: dq 0
mname:  db 'frame', 0
msig:   db '(IDZ)I', 0
class:  db 'Test', 0
say:    db 'say', 0
saysig: db '(Ljava/lang/String;I)V', 0
fmt:    db '%03d|%.2f|%d', 0
        align 16, db 0
four:   dd 1, 2, 30, 40
ortho:  dd 0.0, 1.0, 2.0, 3.0, -1.0, 4.0

init:   mov dword [count], 40
        ret

onload: push rbx                          ; (vm, reserved)
        lea rsi, [env]
        mov edx, 0x10006
        mov rax, [rdi]
        call [rax + 8 * 6]                ; GetEnv(vm, &env, JNI_VERSION_1_6)
        mov rbx, [env]
        mov rdi, rbx
        lea rsi, [class]
        mov rax, [rbx]
        call [rax + 8 * 6]                ; FindClass(env, "Test")
        mov rdi, rbx
        mov rsi, rax
        lea rdx, [methods]
        mov ecx, 1
        mov rax, [rbx]
        call [rax + 8 * 215]              ; RegisterNatives(env, class, methods, 1)
        mov eax, 0x10006
        pop rbx
        ret

frame:  push rbx                          ; (env, class, int, double, boolean)
        push r12
        push r13
        mov r12, rdi
        mov r13, rsi
        inc dword [count]
        lea rdi, [buf]                    ; sprintf(buf, fmt, int, double, boolean)
        lea rsi, [fmt]
        mov eax, 1
        call [gsprintf]
        movss xmm0, [ortho]               ; glOrthof(0, 1, 2, 3, -1, 4)
        movss xmm1, [ortho + 4]
        movss xmm2, [ortho + 8]
        movss xmm3, [ortho + 12]
        movss xmm4, [ortho + 16]
        movss xmm5, [ortho + 20]
        mov rax, [gortho]
        call rax
        movups xmm0, [four]
        phaddd xmm0, xmm0
        phaddd xmm0, xmm0
        movd ebx, xmm0                    ; 73
        lea rdi, [buf]
        mov rax, [gstrlen]
        call rax
        add ebx, eax
        mov rdi, r12
        mov rsi, r13
        lea rdx, [say]
        lea rcx, [saysig]
        mov rax, [r12]
        call [rax + 8 * 113]              ; GetStaticMethodID
        mov [meth], rax
        mov rdi, r12
        lea rsi, [buf]
        mov rax, [r12]
        call [rax + 8 * 167]              ; NewStringUTF
        mov rdi, r12
        mov rsi, r13
        mov rdx, [meth]
        mov rcx, rax
        mov r8d, ebx
        xor eax, eax
        mov r10, [r12]
        call [r10 + 8 * 141]              ; CallStaticVoidMethod(env, class, say, text, n)
        mov eax, [count]
        pop r13
        pop r12
        pop rbx
        ret
shdr:   times 64 db 0
        dd 0, 11                          ; .dynsym, SHT_DYNSYM: its symbols' count
        dq 2, symtab, symtab, symend - symtab
        dd 0, 1
        dq 8, 24
end:
count   equ end                           ; .bss
meth    equ end + 8
env     equ end + 16
buf     equ end + 24
