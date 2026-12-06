; longboot.asm — a floppy that goes from the BIOS to long mode, for the x86-64 PC (tools/test-x64-pc.mjs).
;
;   nasm -f bin -o longboot.img longboot.asm        (tools/test-x64-pc.mjs --build)
;
; The path a real 64-bit loader takes, with nothing else: the BIOS loads the boot sector at 0:7C00, it
; reads the rest of itself with INT 13h, asks INT 15h E820 for the memory map, switches to protected
; mode (LGDT, CR0.PE, a far jump to 32-bit code), builds 4-level page tables, sets CR4.PAE, EFER.LME
; (WRMSR) and CR0.PG, and far-jumps into a 64-bit code segment. On MIRAGE that jump is where the
; 32-bit core hands the CPU over to cpu64 (src/cpu64/pclong.js). In long mode it prints what it sees on
; COM1 and on the VGA text screen: CPUID's long-mode answers, the E820 map, the x86-64-v2 instructions
; (POPCNT, CRC32, PCMPGTQ, PCMPISTRI, PCMPESTRM, CMPXCHG16B, LAHF), REP OUTSB and REP INSB, a far JMP
; and a far CALL through memory, the 8259 remapped and the PIT's IRQ 0 taken through a 64-bit IDT to
; wake HLT, and an exception (#UD) delivered there. Then it writes port F4h (QEMU's isa-debug-exit,
; MIRAGE's stop) and halts. QEMU's transcript is expected.txt (`--capture`, -cpu Nehalem).

bits 16
org 0x7c00

SECTORS equ 15                    ; the image after the boot sector (7E00h-9BFFh)
COM1    equ 0x3f8
PML4    equ 0x10000
E820BUF equ 0x5000

boot:
  cli
  xor ax, ax
  mov ds, ax
  mov es, ax
  mov ss, ax
  mov sp, 0x7c00
  sti
  mov [drive], dl
  mov ax, 0x0200 + SECTORS        ; read SECTORS sectors: cylinder 0, head 0, sector 2 on
  mov cx, 0x0002
  xor dh, dh
  mov bx, 0x7e00
  int 0x13
  jc fail
  ; The memory map, as a kernel's setup code asks for it.
  xor ebx, ebx
  mov di, E820BUF
  xor bp, bp
.e820:
  mov eax, 0xe820
  mov edx, 0x534d4150
  mov ecx, 20
  int 0x15
  jc .e820done
  cmp eax, 0x534d4150
  jne .e820done
  add di, 20
  inc bp
  test ebx, ebx
  jnz .e820
.e820done:
  mov [e820n], bp
  ; Protected mode.
  cli
  lgdt [gdtr]
  mov eax, cr0
  or al, 1
  mov cr0, eax
  jmp 0x08:pm32

fail:
  mov si, failmsg
.l:
  lodsb
  test al, al
  jz .h
  mov ah, 0x0e
  int 0x10
  jmp .l
.h:
  hlt
  jmp .h

failmsg db 'disk error', 0
drive db 0
e820n dw 0

align 8
gdt:
  dq 0
  dq 0x00cf9a000000ffff           ; 08: 32-bit code
  dq 0x00cf92000000ffff           ; 10: data
  dq 0x00af9a000000ffff           ; 18: 64-bit code
gdtr:
  dw gdtr - gdt - 1
  dd gdt

times 510 - ($ - $$) db 0
  dw 0xaa55

; ---- 32-bit protected mode: page tables, then long mode ----
bits 32
pm32:
  mov ax, 0x10
  mov ds, ax
  mov es, ax
  mov ss, ax
  mov esp, 0x7c00
  ; PML4 at 64 KiB, PDPT after it, one PD: the low 1 GiB identity-mapped with 2 MiB pages.
  mov edi, PML4
  mov ecx, 3 * 1024
  xor eax, eax
  rep stosd
  mov dword [PML4], PML4 + 0x1000 + 3
  mov dword [PML4 + 0x1000], PML4 + 0x2000 + 3
  mov edi, PML4 + 0x2000
  mov eax, 0x83
  mov ecx, 512
.pd:
  mov [edi], eax
  add eax, 0x200000
  add edi, 8
  loop .pd
  mov eax, cr4
  or eax, 0x20 | 0x200            ; PAE, OSFXSR
  mov cr4, eax
  mov eax, PML4
  mov cr3, eax
  mov ecx, 0xc0000080             ; EFER.LME
  rdmsr
  or eax, 0x100
  wrmsr
  mov eax, cr0
  or eax, 0x80000000              ; PG: long mode is active (compatibility mode until the jump)
  and eax, ~0x4                   ; EM off: SSE
  or eax, 0x2                     ; MP
  mov cr0, eax
  jmp 0x18:lm64

; ---- 64-bit ----
bits 64
lm64:
  mov ax, 0x10
  mov ds, ax
  mov es, ax
  mov ss, ax
  mov rsp, 0x90000
  call cls
  lea rsi, [rel s_title]
  call puts
  ; EFER as the CPU reports it now (LMA set).
  lea rsi, [rel s_efer]
  call puts
  mov ecx, 0xc0000080
  rdmsr
  call hex64nl
  ; CPUID: the extended leaf, LM and SYSCALL.
  lea rsi, [rel s_cpuid]
  call puts
  mov eax, 0x80000001
  cpuid
  mov eax, edx
  and eax, (1 << 29) | (1 << 11)
  call hex64nl
  ; The memory map: the count and the first two entries' bases and types.
  lea rsi, [rel s_e820]
  call puts
  movzx eax, word [rel e820n]
  test eax, eax
  setnz al
  movzx eax, al
  call hex64nl
  ; x86-64-v2.
  lea rsi, [rel s_popcnt]
  call puts
  mov rax, 0xf0f0f0f00ff00001
  popcnt rax, rax
  call hex64nl
  lea rsi, [rel s_crc]
  call puts
  mov eax, 0xffffffff
  lea rsi, [rel s_title]
  mov ecx, 16
.crc:
  crc32 eax, byte [rsi]
  inc rsi
  loop .crc
  mov rbx, 0x0123456789abcdef
  crc32 rax, rbx
  call hex64nl
  lea rsi, [rel s_gtq]
  call puts
  movdqu xmm0, [rel q_a]
  movdqu xmm1, [rel q_b]
  pcmpgtq xmm0, xmm1
  movq rax, xmm0
  call hex64
  pextrq rax, xmm0, 1
  call hex64nl
  lea rsi, [rel s_istri]
  call puts
  movdqu xmm1, [rel set_vowels]
  movdqu xmm2, [rel text]
  pcmpistri xmm1, xmm2, 0x00      ; equal any, unsigned bytes: the first vowel
  pushfq
  mov eax, ecx
  call hex64
  pop rax
  and eax, 0x8d5
  call hex64nl
  lea rsi, [rel s_ranges]
  call puts
  movdqu xmm1, [rel range_az]
  pcmpistri xmm1, xmm2, 0x44      ; ranges, the last lower-case letter
  mov eax, ecx
  call hex64
  pcmpistrm xmm1, xmm2, 0x04      ; ranges, bit mask
  movq rax, xmm0
  call hex64nl
  lea rsi, [rel s_estrm]
  call puts
  movdqu xmm1, [rel needle]
  mov eax, 3
  mov edx, 16
  pcmpestrm xmm1, xmm2, 0x4c      ; equal ordered, byte mask
  movq rax, xmm0
  call hex64
  pextrq rax, xmm0, 1
  call hex64
  mov eax, 2
  mov edx, 5
  pcmpestri xmm1, xmm2, 0x18      ; equal each, negated
  mov eax, ecx
  call hex64nl
  lea rsi, [rel s_cx16]
  call puts
  mov rax, 1
  mov rdx, 2
  mov rbx, 0x1111
  mov rcx, 0x2222
  lock cmpxchg16b [rel cx16v]
  setz al
  movzx eax, al
  call hex64
  mov rax, [rel cx16v]
  call hex64nl
  lea rsi, [rel s_lahf]
  call puts
  xor eax, eax
  stc
  lahf
  shr eax, 8
  call hex64nl
  ; String output: REP OUTSB to COM1.
  lea rsi, [rel s_outs]
  mov ecx, s_outs_end - s_outs
  mov dx, COM1
  rep outsb
  ; Far JMP and far CALL through memory (64-bit code segment).
  lea rsi, [rel s_far]
  call puts
  jmp far dword [rel farptr]       ; m16:32
.back:
  call far qword [rel farcall]     ; m16:64
  mov eax, 0x600d
  call hex64nl
  ; An IDT: #UD, and IRQ 0 at 20h once the 8259 is remapped.
  mov edi, IDT
  mov ecx, 512
  xor eax, eax
  rep stosq
  mov edi, IDT
  lea rax, [rel isr_ud]
  mov ecx, 6
  call setgate
  lea rax, [rel isr_timer]
  mov ecx, 0x20
  call setgate
  lidt [rel idtr]
  ud2
  lea rsi, [rel s_ud]
  call puts
  mov eax, [rel udcount]
  call hex64nl
  ; 8259: master at 20h, slave at 28h, only IRQ 0 unmasked. PIT channel 0: mode 2, 100 Hz.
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
  mov al, 0xfe
  out 0x21, al
  mov al, 0xff
  out 0xa1, al
  ; String input: REP INSB from the master's mask register (FEh now).
  lea rsi, [rel s_ins]
  call puts
  lea rdi, [rel insbuf]
  mov ecx, 4
  mov dx, 0x21
  rep insb
  mov eax, [rel insbuf]
  call hex64nl
  mov al, 0x34
  out 0x43, al
  mov ax, 11932
  out 0x40, al
  mov al, ah
  out 0x40, al
  sti
.wait:
  hlt
  cmp dword [rel ticks], 5
  jb .wait
  cli
  lea rsi, [rel s_ticks]
  call puts
  mov eax, [rel ticks]
  call hex64nl
  lea rsi, [rel s_done]
  call puts
  mov al, 0
  out 0xf4, al
.halt:
  cli
  hlt
  jmp .halt

farjmp_target:
  jmp lm64.back
farcall_target:
  retfq

isr_ud:
  inc dword [rel udcount]
  add qword [rsp], 2              ; past the UD2
  iretq
isr_timer:
  push rax
  inc dword [rel ticks]
  mov al, 0x20
  out 0x20, al
  pop rax
  iretq

; rdi: the IDT, ecx: the vector, rax: the handler -- a 64-bit interrupt gate, selector 18h.
setgate:
  shl ecx, 4
  add rdi, rcx
  mov [rdi], ax
  mov word [rdi + 2], 0x18
  mov word [rdi + 4], 0x8e00
  shr rax, 16
  mov [rdi + 6], ax
  shr rax, 16
  mov [rdi + 8], eax
  mov dword [rdi + 12], 0
  mov edi, IDT
  ret

; ---- output: COM1 and the VGA text screen ----
; putc: al
putc:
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
  cmp al, 10
  je .nl
  push rdi
  mov rdi, [rel cursor]
  mov ah, 0x07
  mov [rdi], ax
  add qword [rel cursor], 2
  pop rdi
  ret
.nl:
  push rax
  push rdx
  mov rax, [rel cursor]
  sub rax, 0xb8000
  xor edx, edx
  push rcx
  mov ecx, 160
  div rcx
  pop rcx
  inc rax
  imul rax, rax, 160
  add rax, 0xb8000
  mov [rel cursor], rax
  pop rdx
  pop rax
  ret
; puts: rsi, zero-terminated
puts:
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
; hex64: rax as 16 hex digits and a space; hex64nl: and a newline
hex64:
  push rcx
  push rbx
  mov rbx, rax
  mov ecx, 16
.d:
  rol rbx, 4
  mov al, bl
  and al, 15
  add al, '0'
  cmp al, '9'
  jbe .p
  add al, 'a' - '9' - 1
.p:
  call putc
  loop .d
  mov al, ' '
  call putc
  pop rbx
  pop rcx
  ret
hex64nl:
  call hex64
  mov al, 10
  jmp putc
cls:
  mov rdi, 0xb8000
  mov ecx, 80 * 25
  mov ax, 0x0720
  rep stosw
  mov qword [rel cursor], 0xb8000
  ret

s_title db 'MIRAGE x86-64 PC boot test', 10, 0
s_efer db 'EFER ', 0
s_cpuid db 'CPUID 80000001 EDX LM SYSCALL ', 0
s_e820 db 'E820 entries ', 0
s_popcnt db 'POPCNT ', 0
s_crc db 'CRC32C ', 0
s_gtq db 'PCMPGTQ ', 0
s_istri db 'PCMPISTRI any ', 0
s_ranges db 'PCMPISTRI/M ranges ', 0
s_estrm db 'PCMPESTRM/ESTRI ', 0
s_cx16 db 'CMPXCHG16B ', 0
s_lahf db 'LAHF ', 0
s_outs db 'REP OUTSB to COM1', 10
s_outs_end:
s_ins db 'REP INSB ', 0
s_far db 'far JMP/CALL ', 0
s_ud db '#UD delivered ', 0
s_ticks db 'IRQ 0 ticks ', 0
s_done db 'done', 10, 0

align 16
q_a dq 5, -3
q_b dq -7, 4
set_vowels db 'aeiou', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
text db 'Hello, long mode'          ; 16 bytes, no terminator: the implicit length is 16
range_az db 'az', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
needle db 'lo,', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
cx16v dq 1, 2
farptr dd farjmp_target
  dw 0x18
farcall dq farcall_target
  dw 0x18
insbuf dd 0
udcount dd 0
ticks dd 0
cursor dq 0xb8000
idtr:
  dw 256 * 16 - 1
  dq IDT
IDT equ 0x20000                   ; 4 KiB, cleared before use

times (SECTORS + 1) * 512 - ($ - $$) db 0
