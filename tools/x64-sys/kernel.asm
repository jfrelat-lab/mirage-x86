; kernel.asm — a tiny long-mode test kernel for cpu64's system mode (tools/test-x64-sys.mjs).
;
;   nasm -f bin -o kernel.bin kernel.asm        (tools/test-x64-sys.mjs --build)
;
; One flat image linked at 1 MiB. QEMU boots it through Multiboot (the a.out kludge: a flat binary) and
; its 32-bit stub enters long mode; MIRAGE enters it directly at `entry64` (the address at offset 0x40,
; after "M64E"), in long mode with paging on, as a 64-bit boot loader leaves a kernel. From entry64 on,
; both run the same code: it loads its own GDT, IDT, TSS and page tables, then runs one test after
; another and prints what each saw on COM1. QEMU's transcript is the expected one (expected.txt).
;
; Tested: #UD, #DE, #PF (CR2 and the error code: not present, write, read-only with CR0.WP, user),
; #GP (non-canonical, a selector past the GDT, CPL 3 doing CLI/HLT/IN, an INT through a DPL 0 gate),
; INT3, INT n with an IST stack, the frames pushed (SS:RSP RFLAGS CS:RIP), SWAPGS, Accessed/Dirty,
; INVLPG, a CR3 switch, code run from the upper half, a store into code through another mapping, the
; PIT's IRQ 0 through the 8259 waking HLT, POPF and IF, SYSCALL/SYSRET, IRETQ to CPL 3 and back.

bits 32
org 0x100000

KCS     equ 0x10
KDS     equ 0x18
UDS     equ 0x2b
UCS     equ 0x33
TSSSEL  equ 0x40
COM1    equ 0x3f8
UBASE   equ 0x400000            ; the test page table covers 0x400000-0x5fffff

start:
  jmp mb_entry
align 4
mb_header:
  dd 0x1badb002
  dd 0x00010000
  dd -(0x1badb002 + 0x00010000)
  dd mb_header                  ; header_addr
  dd start                      ; load_addr
  dd image_end                  ; load_end_addr
  dd bss_end                    ; bss_end_addr
  dd mb_entry                   ; entry_addr

times 0x40 - ($ - $$) db 0
  db 'M64E'
  dd 0
  dq entry64

; ---- the 32-bit stub (QEMU only): identity-map 1 GiB with 2 MiB pages, enter long mode ----
mb_entry:
  cli
  mov edi, boot_pml4
  mov ecx, 3 * 4096 / 4
  xor eax, eax
  rep stosd
  mov dword [boot_pml4], boot_pdpt + 3
  mov dword [boot_pdpt], boot_pd + 3
  mov edi, boot_pd
  mov eax, 0x83
  mov ecx, 512
.pd:
  mov [edi], eax
  add eax, 0x200000
  add edi, 8
  loop .pd
  mov eax, cr4
  or eax, 0x20
  mov cr4, eax
  mov eax, boot_pml4
  mov cr3, eax
  mov ecx, 0xc0000080
  rdmsr
  or eax, 0x100
  wrmsr
  mov eax, cr0
  or eax, 0x80000001
  mov cr0, eax
  lgdt [gdtr]
  jmp KCS:entry64

; ---- 64-bit from here: both machines ----
bits 64
default abs

%macro PRINT 1
  [section .rodata]
  %%s: db %1, 0
  __?SECT?__
  lea rsi, [rel %%s]
  call puts
%endmacro
%macro PRINTHEX 2              ; label, value (a register or memory operand)
  PRINT %1
  mov rax, %2
  call puthex
%endmacro
%macro NL 0
  mov al, 10
  call putc
%endmacro
%macro EXPECT 1                ; the next fault resumes at %1
  lea rax, [rel %1]
  mov [rel resume], rax
%endmacro

entry64:
  lgdt [rel gdtr]
  push KCS
  lea rax, [rel .cs]
  push rax
  o64 retf
.cs:
  mov ax, KDS
  mov ds, ax
  mov es, ax
  mov ss, ax
  xor eax, eax
  mov fs, ax
  mov gs, ax
  lea rsp, [rel kstack_top]
  call serial_init
  PRINT "MIRAGE x86-64 system test"
  NL

  ; CR0.WP on, CR4.PGE on
  mov rax, cr0
  or eax, 0x10000
  mov cr0, rax
  ; ---- page tables ----
  call build_tables
  lea rax, [rel pml4]
  mov cr3, rax
  ; ---- IDT, TSS ----
  call build_idt
  lidt [rel idtr]
  call build_tss
  mov ax, TSSSEL
  ltr ax
  str ax
  PRINTHEX "TR ", rax
  NL

  ; ---- exceptions in the kernel ----
  EXPECT kt1
  ud2
kt1:
  EXPECT kt2
  xor edx, edx
  mov eax, 7
  xor ecx, ecx
  div ecx
kt2:
  EXPECT kt3
  mov al, [UBASE + 0x4000]            ; not present
kt3:
  EXPECT kt4
  mov byte [UBASE + 0x4000], 1        ; not present, write
kt4:
  EXPECT kt5
  mov byte [UBASE + 0x3000], 1        ; read-only, CR0.WP=1
kt5:
  EXPECT kt6
  mov rax, 0x0000800000000000
  mov al, [rax]                       ; non-canonical: #GP(0)
kt6:
  EXPECT kt7
  mov ax, 0x1000
  mov ds, ax                          ; past the GDT: #GP(0x1000)
kt7:
  mov ax, KDS
  mov ds, ax
  int3
  int 0x41                            ; IST1
  int 0x42                            ; a trap gate: IF stays as it was
  push rax
  int 0x42                            ; from an RSP that is not 16-aligned: the frame is aligned
  pop rax

  ; ---- SWAPGS ----
  mov ecx, 0xc0000101
  lea rax, [rel gsA]
  mov rdx, rax
  shr rdx, 32
  wrmsr
  mov ecx, 0xc0000102
  lea rax, [rel gsB]
  mov rdx, rax
  shr rdx, 32
  wrmsr
  PRINTHEX "GS ", [gs:0]
  swapgs
  PRINTHEX " SWAPGS ", [gs:0]
  swapgs
  mov ecx, 0xc0000102
  rdmsr
  shl rdx, 32
  or rax, rdx
  lea rdx, [rel gsB]
  sub rax, rdx
  PRINTHEX " KGS-gsB ", rax
  NL

  ; ---- Accessed and Dirty ----
  mov rax, [rel pt + 8 * 1]           ; the PTE of UBASE+0x1000
  and eax, 0x60
  PRINTHEX "AD ", rax
  mov al, [UBASE + 0x1000]
  mov rax, [rel pt + 8 * 1]
  and eax, 0x60
  PRINTHEX " ", rax
  mov byte [UBASE + 0x1000], 0
  mov rax, [rel pt + 8 * 1]
  and eax, 0x60
  PRINTHEX " ", rax
  NL

  ; ---- INVLPG and CR3 ----
  mov eax, [UBASE + 0x7000]
  PRINTHEX "INVLPG ", rax
  lea rax, [rel frameB]
  or rax, 3
  mov [rel pt + 8 * 7], rax
  invlpg [UBASE + 0x7000]
  mov eax, [UBASE + 0x7000]
  PRINTHEX " ", rax
  lea rax, [rel pml4b]
  mov cr3, rax
  mov eax, [UBASE + 0x7000]
  PRINTHEX " CR3 ", rax
  lea rax, [rel pml4]
  mov cr3, rax
  mov eax, [UBASE + 0x7000]
  PRINTHEX " ", rax
  NL

  ; ---- the upper half ----
  lea rax, [rel whereami]
  mov rdx, 0xffffffff80000000
  add rax, rdx
  call rax
  PRINTHEX "UPPER ", rax
  NL

  ; ---- a store into code through another mapping ----
  call UBASE + 0x6000
  PRINTHEX "SMC ", rax
  mov dword [UBASE + 0x5001], 2
  call UBASE + 0x6000
  PRINTHEX " ", rax
  mov dword [UBASE + 0x5001], 3
  call UBASE + 0x6000
  PRINTHEX " ", rax
  NL

  ; ---- one linear page, two address spaces; then INVLPG on a code page ----
  call UBASE + 0x8000
  PRINTHEX "CODE CR3 ", rax
  lea rax, [rel pml4b]
  mov cr3, rax
  call UBASE + 0x8000
  PRINTHEX " ", rax
  lea rax, [rel pml4]
  mov cr3, rax
  call UBASE + 0x8000
  PRINTHEX " ", rax
  lea rax, [rel codeY]
  or rax, 1
  mov [rel pt + 8 * 8], rax
  invlpg [UBASE + 0x8000]
  call UBASE + 0x8000
  PRINTHEX " INVLPG ", rax
  NL

  ; ---- POPF and IF ----
  pushfq
  or qword [rsp], 0x200
  popfq
  pushfq
  pop rax
  and eax, 0x200
  cli
  PRINTHEX "POPF IF ", rax
  NL

  ; ---- FWAIT, MOVNTI ----
  fninit
  fwait
  mov rax, 0x1122334455667788
  movnti [rel ntslot], rax
  PRINTHEX "FWAIT MOVNTI ", [rel ntslot]
  NL

  ; ---- the timer: PIT channel 0 at 100 Hz, IRQ 0 at vector 0x20, HLT until 5 ticks ----
  call pic_init
  mov al, 0x34
  out 0x43, al
  mov ax, 11932
  out 0x40, al
  mov al, ah
  out 0x40, al
  mov al, 0xfe
  out 0x21, al
  sti
.wait:
  hlt
  cmp dword [rel ticks], 5
  jb .wait
  cli
  mov al, 0xff
  out 0x21, al
  mov eax, [rel ticks]
  PRINTHEX "TICKS ", rax
  NL

  ; ---- CPUID ----
  mov eax, 0x80000001
  cpuid
  shr edx, 29
  and edx, 1
  PRINTHEX "LM ", rdx
  NL

  ; ---- user mode: SYSCALL, SYSRET, faults at CPL 3, back ----
  mov ecx, 0xc0000081                 ; STAR: SYSCALL CS 0x10, SYSRET base 0x23 (CS 0x33, SS 0x2b)
  xor eax, eax
  mov edx, 0x00230010
  wrmsr
  mov ecx, 0xc0000082
  lea rax, [rel syscall_entry]
  mov rdx, rax
  shr rdx, 32
  wrmsr
  mov ecx, 0xc0000084
  mov eax, 0x700                      ; FMASK: TF IF DF
  xor edx, edx
  wrmsr
  mov ecx, 0xc0000080
  rdmsr
  or eax, 1
  wrmsr
  mov [rel saved_ksp], rsp
  push UDS
  push UBASE + 0x2000
  push 0x202
  push UCS
  push UBASE
  iretq
back_from_user:
  PRINT "BACK IN THE KERNEL"
  NL
  mov ax, cs
  PRINTHEX "CS ", rax
  NL
  PRINT "DONE"
  NL
  mov al, 0
  out 0xf4, al                        ; QEMU's isa-debug-exit; MIRAGE's machine stops here too
  cli
  hlt

; ---- user code: runs at UBASE (this page is mapped there, user, read-only) ----
align 4096
user_code:
  mov eax, 1
  syscall
  mov eax, 2
  mov rdi, 0x1234
  syscall
  int 0x80
%macro UEXPECT 1
  mov eax, 3
  lea rdi, [rel %1]
  syscall
%endmacro
  UEXPECT .u1
  cli
.u1:
  UEXPECT .u2
  hlt
.u2:
  UEXPECT .u3
  mov al, [UBASE + 0x2000 + 0x0]      ; fine: the user stack page
  mov al, [UBASE + 0x3000]            ; supervisor page: #PF P|U
.u3:
  UEXPECT .u4
  mov byte [UBASE], 1                 ; user read-only page: #PF P|W|U
.u4:
  UEXPECT .u5
  in al, 0x80
.u5:
  UEXPECT .u6
  int 0x41                            ; a DPL 0 gate: #GP(0x41*8+2)
.u6:
  UEXPECT .u7
  mov rax, 0xffffffff80100000
  mov al, [rax]                       ; the kernel's upper half: #PF P|U
.u7:
  pushfq
  pop rdi
  mov eax, 4
  syscall
  mov eax, 99
  syscall
  ud2
align 4096
user_code_end:

; ---- the SMC page: `mov eax, imm32; ret`, mapped at UBASE+0x6000 (code) and +0x5000 (data) ----
smc_page:
  mov eax, 1
  ret
align 4096
codeX:
  mov eax, 0x11
  ret
align 4096
codeY:
  mov eax, 0x22
  ret
align 4096

; ---- kernel routines ----
whereami:
  lea rax, [rel whereami]
  ret

serial_init:
  mov dx, COM1 + 1
  xor al, al
  out dx, al
  mov dx, COM1 + 3
  mov al, 0x80
  out dx, al
  mov dx, COM1
  mov al, 1
  out dx, al
  mov dx, COM1 + 1
  xor al, al
  out dx, al
  mov dx, COM1 + 3
  mov al, 3
  out dx, al
  mov dx, COM1 + 2
  mov al, 0xc7
  out dx, al
  ret

putc:                                 ; al
  push rdx
  push rax
  mov dx, COM1 + 5
.w:
  in al, dx
  test al, 0x20
  jz .w
  pop rax
  mov dx, COM1
  out dx, al
  pop rdx
  ret

puts:                                 ; rsi
  push rax
.l:
  lodsb
  test al, al
  jz .e
  call putc
  jmp .l
.e:
  pop rax
  ret

puthex:                               ; rax, 16 digits
  push rcx
  push rdx
  push rax
  mov rdx, rax
  mov ecx, 16
.d:
  rol rdx, 4
  mov al, dl
  and al, 15
  add al, '0'
  cmp al, '9'
  jbe .p
  add al, 'a' - '9' - 1
.p:
  call putc
  loop .d
  pop rax
  pop rdx
  pop rcx
  ret

pic_init:
  mov al, 0x11
  out 0x20, al
  out 0xa0, al
  mov al, 0x20
  out 0x21, al
  mov al, 0x28
  out 0xa1, al
  mov al, 4
  out 0x21, al
  mov al, 2
  out 0xa1, al
  mov al, 1
  out 0x21, al
  out 0xa1, al
  mov al, 0xff
  out 0x21, al
  out 0xa1, al
  ret

; Page tables: PML4[0] -> PDPT -> PD: 2 MiB identity pages for 0-1 GiB (supervisor), except PD[2]
; (0x400000) -> PT with the test pages. PML4[511] -> PDPT_hi[510] -> the same PD: the upper half
; 0xffffffff80000000 maps physical 0. pml4b: the same but its PT maps UBASE+0x7000 to frameC.
build_tables:
  lea rdi, [rel pml4]
  mov ecx, (bss_tables_end - pml4) / 8
  xor eax, eax
  rep stosq
  lea rax, [rel pdpt]
  or rax, 7
  mov [rel pml4], rax
  mov [rel pml4b], rax
  lea rax, [rel pdpt_hi]
  or rax, 3
  mov [rel pml4 + 511 * 8], rax
  mov [rel pml4b + 511 * 8], rax
  lea rax, [rel pd]
  or rax, 7
  mov [rel pdpt], rax
  lea rax, [rel pd]
  or rax, 3
  mov [rel pdpt_hi + 510 * 8], rax
  lea rax, [rel pdpt_b]
  or rax, 7
  mov [rel pml4b], rax
  lea rax, [rel pd_b]
  or rax, 7
  mov [rel pdpt_b], rax
  lea rdi, [rel pd]
  lea rsi, [rel pd_b]
  mov eax, 0x83
  mov ecx, 512
.pd:
  mov [rdi], rax
  mov [rsi], rax
  add rax, 0x200000
  add rdi, 8
  add rsi, 8
  loop .pd
  lea rax, [rel pt]
  or rax, 7
  mov [rel pd + 2 * 8], rax
  lea rax, [rel pt_b]
  or rax, 7
  mov [rel pd_b + 2 * 8], rax
  ; the test pages
  lea rax, [rel user_code]
  or rax, 5                           ; user, read-only
  mov [rel pt + 0 * 8], rax
  lea rax, [rel udata]
  or rax, 7
  mov [rel pt + 1 * 8], rax           ; data
  lea rax, [rel ustack]
  or rax, 7
  mov [rel pt + 2 * 8], rax           ; user page 2 (the user stack starts at its bottom, UBASE+0x2000, and grows into page 1)
  lea rax, [rel kpage]
  or rax, 1                           ; supervisor, read-only
  mov [rel pt + 3 * 8], rax
  ; pt[4]: not present
  lea rax, [rel smc_page]
  or rax, 3
  mov [rel pt + 5 * 8], rax           ; data view of the SMC page
  lea rax, [rel smc_page]
  or rax, 1
  mov [rel pt + 6 * 8], rax           ; code view
  lea rax, [rel frameA]
  or rax, 3
  mov [rel pt + 7 * 8], rax
  lea rax, [rel codeX]
  or rax, 1
  mov [rel pt + 8 * 8], rax           ; code: codeX here, codeY in pt_b
  ; pt_b: the same pages, but frameC at UBASE+0x7000
  lea rsi, [rel pt]
  lea rdi, [rel pt_b]
  mov ecx, 512
  rep movsq
  lea rax, [rel frameC]
  or rax, 3
  mov [rel pt_b + 7 * 8], rax
  lea rax, [rel codeY]
  or rax, 1
  mov [rel pt_b + 8 * 8], rax
  mov dword [rel frameA], 0xaaaa
  mov dword [rel frameB], 0xbbbb
  mov dword [rel frameC], 0xcccc
  ret

; IDT: every vector 0-255 through its stub; 0x41 uses IST1; 0x42 is a trap gate; 0x80 has DPL 3.
build_idt:
  lea rdi, [rel idt]
  lea rsi, [rel stubs]
  xor ecx, ecx
.g:
  mov rax, rsi
  mov [rdi], ax                       ; offset 15:0
  mov word [rdi + 2], KCS
  mov word [rdi + 4], 0x8e00          ; present, DPL 0, interrupt gate
  shr rax, 16
  mov [rdi + 6], ax
  shr rax, 16
  mov [rdi + 8], eax
  mov dword [rdi + 12], 0
  add rdi, 16
  add rsi, STUB
  inc ecx
  cmp ecx, 256
  jb .g
  lea rdi, [rel idt]
  mov byte [rdi + 0x41 * 16 + 4], 1   ; IST1
  mov byte [rdi + 0x42 * 16 + 5], 0x8f
  mov byte [rdi + 0x80 * 16 + 5], 0xee
  ret

build_tss:
  lea rax, [rel kstack_top]
  mov [rel tss + 4], rax              ; RSP0
  lea rax, [rel ist1_top]
  mov [rel tss + 0x24], rax           ; IST1
  mov word [rel tss + 0x66], 104      ; no I/O bitmap
  lea rax, [rel tss]
  lea rdi, [rel gdt + TSSSEL]
  mov word [rdi], 103
  mov [rdi + 2], ax
  shr rax, 16
  mov [rdi + 4], al
  mov byte [rdi + 5], 0x89            ; present, available 64-bit TSS
  mov byte [rdi + 6], 0
  mov [rdi + 7], ah
  shr rax, 16
  mov [rdi + 8], eax
  mov dword [rdi + 12], 0
  ret

; ---- interrupt stubs: 256 of them, STUB bytes each ----
STUB equ 16
stubs:
%assign v 0
%rep 256
  %if v == 8 || (v >= 10 && v <= 14) || v == 17 || v == 21
    push qword v                      ; the CPU pushed an error code
    jmp near isr_common
  %else
    push qword 0
    push qword v
    jmp near isr_common
  %endif
  times stubs + (v + 1) * STUB - $ db 0xcc
%assign v v + 1
%endrep

; The frame: [rsp] vector, [rsp+8] error code, then RIP CS RFLAGS RSP SS.
isr_common:
  push rax
  push rcx
  push rdx
  push rsi
  push rdi
  ; frame offsets now: +40 vector, +48 error, +56 RIP, +64 CS, +72 RFLAGS, +80 RSP, +88 SS
  mov rax, [rsp + 40]
  cmp rax, 0x20
  je .timer
  PRINTHEX "INT ", [rsp + 40]
  PRINTHEX " err ", [rsp + 48]
  PRINTHEX " rip ", [rsp + 56]
  PRINTHEX " cs ", [rsp + 64]
  mov rax, [rsp + 72]
  and eax, 0x3200
  PRINTHEX " if ", rax
  PRINTHEX " rsp ", [rsp + 80]
  PRINTHEX " ss ", [rsp + 88]
  lea rax, [rsp + 56]
  PRINTHEX " frame ", rax
  cmp qword [rsp + 40], 14
  jne .nocr2
  mov rax, cr2
  PRINTHEX " cr2 ", rax
.nocr2:
  NL
  mov rax, [rsp + 40]
  cmp rax, 32
  jae .ret                            ; INT n: back after it
  cmp rax, 3
  je .ret                             ; INT3: a trap
  mov rax, [rel resume]
  test rax, rax
  jz .stuck
  mov [rsp + 56], rax
  mov qword [rel resume], 0
.ret:
  pop rdi
  pop rsi
  pop rdx
  pop rcx
  pop rax
  add rsp, 16
  iretq
.stuck:
  PRINT "UNEXPECTED"
  NL
  mov al, 1
  out 0xf4, al
  cli
  hlt
.timer:
  inc dword [rel ticks]
  mov al, 0x20
  out 0x20, al
  jmp .ret

; SYSCALL: on the user's stack (a test); RAX 1-2 print, 3 sets `resume`, 4 prints RDI, 99 returns to the kernel.
syscall_entry:
  cmp eax, 3
  je .resume
  cmp eax, 99
  je .exit
  push rax
  push rsi
  PRINTHEX "SYSCALL ", rax
  PRINTHEX " rcx ", rcx
  mov rax, r11
  and eax, 0x3fd7
  PRINTHEX " r11 ", rax
  PRINTHEX " rdi ", rdi
  pushfq
  pop rax
  and eax, 0x3700
  PRINTHEX " flags ", rax
  NL
  pop rsi
  pop rax
  o64 sysret
.resume:
  mov [rel resume], rdi
  o64 sysret
.exit:
  mov rsp, [rel saved_ksp]
  jmp back_from_user

[section .rodata]
align 8
gdtr:
  dw gdt_end - gdt - 1
  dq gdt
align 16
gdt:
  dq 0
  dq 0
  dq 0x00af9a000000ffff               ; 0x10 kernel code, 64-bit
  dq 0x00cf92000000ffff               ; 0x18 kernel data
  dq 0x00cffa000000ffff               ; 0x20 user code, 32-bit (SYSRET's base)
  dq 0x00cff2000000ffff               ; 0x28 user data
  dq 0x00affa000000ffff               ; 0x30 user code, 64-bit
  dq 0
  dq 0, 0                             ; 0x40 the TSS (16 bytes, filled in)
gdt_end:
idtr:
  dw 256 * 16 - 1
  dq idt
gsA: dq 0x4141414141414141
gsB: dq 0x4242424242424242
resume: dq 0
saved_ksp: dq 0
ticks: dd 0
align 8
ntslot: dq 0

align 4096
image_end:

; ---- zero-filled: Multiboot's bss_end and MIRAGE's RAM ----
absolute image_end
boot_pml4: resb 4096
boot_pdpt: resb 4096
boot_pd: resb 4096
pml4: resb 4096
pdpt: resb 4096
pdpt_hi: resb 4096
pd: resb 4096
pt: resb 4096
pml4b: resb 4096
pdpt_b: resb 4096
pd_b: resb 4096
pt_b: resb 4096
bss_tables_end:
udata: resb 4096
ustack: resb 4096
kpage: resb 4096
frameA: resb 4096
frameB: resb 4096
frameC: resb 4096
idt: resb 4096
tss: resb 4096
ist_area: resb 4096
ist1_top:
kstack: resb 16384
kstack_top:
bss_end:
