; A library's calls into JNI as an x86-64 one makes them (tools/test.js, "Android: JNI for an x86-64 library"): the `...`
; form with arguments in registers and on the stack, a va_list half spent, an array of jvalue, a float and a double
; answered, a jlong field written and read whole, RegisterNatives' 24-byte entries, GetJavaVM and GetEnv's 8-byte words.
; nasm -f bin; test.js puts it after an ELF64 header at 0x400078. Traps: 0 gives the JNIEnv, 1 says a 64-bit integer,
; 2 a double, 3 a float, 4 ends.
bits 64
org 0x400078
HLE equ 0x48000000
%macro trap 1
  mov eax, HLE + %1
  syscall
%endmacro
%macro jni 1
  mov rdi, r12
  call [r13 + 8 * %1]
%endmacro
start:
  trap 0
  mov r12, rax                     ; env
  mov r13, [rax]                   ; its functions
  lea rsi, [rel cls_name]
  jni 6                            ; FindClass
  mov r14, rax
  mov rsi, r14
  lea rdx, [rel f_name]
  lea rcx, [rel f_sig]
  jni 113                          ; GetStaticMethodID
  mov r15, rax
  ; CallStaticLongMethod(env, c, f, 7, 0x123456789a, -3, 2.5, 99): three in RCX R8 R9, the double in XMM0, the last on the stack
  sub rsp, 16
  mov qword [rsp], 99
  mov rsi, r14
  mov rdx, r15
  mov ecx, 7
  mov r8, 0x123456789a
  mov r9, -3
  movsd xmm0, [rel two_half]
  mov al, 1
  jni 132
  add rsp, 16
  mov rdi, rax
  trap 1
  ; CallStaticDoubleMethodA(env, c, g, { 1.5f, -2, true })
  mov rsi, r14
  lea rdx, [rel g_name]
  lea rcx, [rel g_sig]
  jni 113
  mov rsi, r14
  mov rdx, rax
  lea rcx, [rel jv]
  jni 140
  trap 2
  ; CallStaticVoidMethodV(env, c, h, va): 11 and 0.25 from the registers' save area, 12, 0.75 and -5 from the stack's
  mov rsi, r14
  lea rdx, [rel h_name]
  lea rcx, [rel h_sig]
  jni 113
  mov rsi, r14
  mov rdx, rax
  lea rcx, [rel va]
  jni 142
  ; CallStaticFloatMethod(env, c, k)
  mov rsi, r14
  lea rdx, [rel k_name]
  lea rcx, [rel k_sig]
  jni 113
  mov rsi, r14
  mov rdx, rax
  jni 135
  trap 3
  ; SetStaticLongField(env, c, n, 0x123456789abcdef0), then GetStaticLongField
  mov rsi, r14
  lea rdx, [rel n_name]
  lea rcx, [rel n_sig]
  jni 144
  mov rbx, rax
  mov rsi, r14
  mov rdx, rbx
  mov rcx, 0x123456789abcdef0
  jni 160
  mov rsi, r14
  mov rdx, rbx
  jni 151
  mov rdi, rax
  trap 1
  ; RegisterNatives(env, c, two, 2)
  mov rsi, r14
  lea rdx, [rel natives]
  mov ecx, 2
  jni 215
  ; GetJavaVM(env, &vm), then vm's GetEnv(vm, &env2, JNI_VERSION_1_6): both words over -1
  lea rsi, [rel vm]
  jni 219
  mov rdi, [rel vm]
  lea rsi, [rel env2]
  mov edx, 0x10006
  mov rax, [rdi]
  call [rax + 8 * 6]
  mov rdi, [rel env2]
  trap 1
  mov rdi, [rel vm]
  trap 1
  trap 4
  hlt

align 8, db 0
two_half: dq 2.5
jv: dd 1.5, 0
    dq -2
    db 1, 0, 0, 0, 0, 0, 0, 0
va: dd 40, 160
    dq over, save
save: times 5 dq 0
    dq 11                          ; R9's slot
    times 7 dq 0, 0
    dq 0.25, 0                     ; XMM7's
over: dq 12, 0.75, -5
natives: dq f_name, f_sig, 0x1234, g_name, g_sig, 0x5678
vm: dq -1
env2: dq -1
cls_name: db 'a/B', 0
f_name: db 'f', 0
f_sig: db '(IJIDI)J', 0
g_name: db 'g', 0
g_sig: db '(FJZ)D', 0
h_name: db 'h', 0
h_sig: db '(IIDDJ)V', 0
k_name: db 'k', 0
k_sig: db '()F', 0
n_name: db 'n', 0
n_sig: db 'J', 0
