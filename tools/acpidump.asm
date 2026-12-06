; acpidump.asm — what a PC's ACPI firmware presents, on COM1: the E820 map, the RSDP found in
; E0000h-FFFFFh, every table it leads to (RSDT, XSDT, each RSDT entry, the FADT's FACS and DSDT) as
; hex, then the fixed hardware the FADT names: PM1a control before and after the SMI_CMD write of
; ACPI_ENABLE, PM1a status, and the PM timer's count over 18 BIOS ticks (about 3,540,000 at
; 3.579545 MHz).
;
;   nasm -f bin tools/acpidump.asm -o /tmp/acpidump.img
;   qemu-system-i386 -M pc -m 128 -nodefaults -vga std -drive format=raw,file=/tmp/acpidump.img,if=floppy \
;     -boot a -serial file:/tmp/acpidump.txt -display none -device isa-debug-exit   (SeaBIOS + QEMU's tables)
;   MIRAGE_ACPI=1 MIRAGE_PCI=1 node tools/v86/serialboot.mjs /tmp/acpidump.img     (MIRAGE)
;
; tools/acpi-compare.mjs reads two such transcripts and compares them table by table. The tables
; above 1 MiB are copied down with INT 15h AH=87h, which both BIOSes have.
bits 16
org 0x7c00
    jmp 0:start
start:
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7000
    mov [drive], dl
    mov ax, 0x0210                  ; read 16 sectors: the rest of the probe, to 7E00h
    mov cx, 0x0002
    xor dh, dh
    mov bx, 0x7e00
    int 0x13
    jmp main

drive: db 0

    times 510 - ($ - $$) db 0
    dw 0xaa55

; ---------------------------------------------------------------------------------------------
main:
    mov si, s_hello
    call puts
    ; ---- E820 ----
    xor ebx, ebx
.e820:
    mov eax, 0xe820
    mov edx, 0x534d4150
    mov ecx, 20
    mov di, e820buf
    int 0x15
    jc .e820done
    push ebx
    mov si, s_e820
    call puts
    mov eax, [e820buf + 4]
    call hex32
    mov eax, [e820buf]
    call hex32
    mov al, ' '
    call putc
    mov eax, [e820buf + 12]
    call hex32
    mov eax, [e820buf + 8]
    call hex32
    mov al, ' '
    call putc
    mov eax, [e820buf + 16]
    call hex8
    call crlf
    pop ebx
    test ebx, ebx
    jnz .e820
.e820done:
    ; ---- the RSDP: 16-byte boundaries of E0000h-FFFFFh ----
    mov ax, 0xe000
.scan:
    mov es, ax
    xor di, di
    mov si, s_rsdsig
    mov cx, 8
    repe cmpsb
    je .found
    inc ax
    jnz .scan
    mov si, s_nordsp
    call puts
    jmp done
.found:
    mov [rsdpseg], ax
    mov si, s_rsdp
    call puts
    movzx eax, word [rsdpseg]
    shl eax, 4
    call hex32
    call crlf
    mov cx, 20
    cmp byte [es:15], 2
    jb .r1
    mov cx, 36
.r1:
    xor si, si
    call hexdump                    ; ES:SI, CX bytes
    mov es, [rsdpseg]
    mov eax, [es:16]
    mov [rsdt], eax
    mov eax, [es:24]
    mov [xsdt], eax
    cmp byte [es:15], 2
    jb .noxsdt
    mov eax, [xsdt]
    test eax, eax
    jz .noxsdt
    mov bx, 0x3000
    call table                      ; the XSDT, dumped (its entries are the RSDT's)
.noxsdt:
    mov eax, [rsdt]
    mov bx, 0x2000                  ; keep the RSDT at 2000:0
    call table
    jc done
    mov ax, 0x2000
    mov es, ax
    mov ecx, [es:4]
    sub ecx, 36
    shr ecx, 2
    mov si, 36
.entry:
    jcxz .entries_done
    push cx
    push si
    mov ax, 0x2000
    mov es, ax
    mov eax, [es:si]
    mov bx, 0x1000
    call table
    mov ax, 0x1000
    mov es, ax
    cmp dword [es:0], 'FACP'
    jne .nf
    mov eax, [es:36]
    mov [facs], eax
    mov eax, [es:40]
    mov [dsdt], eax
    mov eax, [es:48]
    mov [smicmd], ax
    mov al, [es:52]
    mov [acpien], al
    mov eax, [es:56]
    mov [pm1aevt], ax
    mov eax, [es:64]
    mov [pm1acnt], ax
    mov eax, [es:76]
    mov [pmtmr], ax
.nf:
    pop si
    pop cx
    add si, 4
    dec cx
    jmp .entry
.entries_done:
    mov eax, [facs]
    test eax, eax
    jz .nofacs
    mov bx, 0x1000
    call table
.nofacs:
    mov eax, [dsdt]
    test eax, eax
    jz .nodsdt
    mov bx, 0x1000
    call table
.nodsdt:
    ; ---- the fixed hardware ----
    mov dx, [pm1acnt]
    test dx, dx
    jz done
    mov si, s_cnt
    call puts
    in ax, dx
    call hex16
    mov dx, [smicmd]
    test dx, dx
    jz .noen
    mov al, [acpien]
    out dx, al
.noen:
    mov dx, [pm1acnt]
    mov cx, 0
.wait_en:                           ; SCI_EN may take a moment on real hardware
    in ax, dx
    test al, 1
    jnz .en
    loop .wait_en
.en:
    mov al, ' '
    call putc
    in ax, dx
    call hex16
    mov si, s_sts
    call puts
    mov dx, [pm1aevt]
    in ax, dx
    call hex16
    add dx, 2
    mov al, ' '
    call putc
    in ax, dx
    call hex16
    call crlf
    ; PM timer over 18 BIOS ticks
    mov dx, [pmtmr]
    test dx, dx
    jz done
    sti
    call tickedge
    mov dx, [pmtmr]
    in eax, dx
    mov [t0], eax
    mov cx, 18
.t:
    call tickedge
    loop .t
    mov dx, [pmtmr]
    in eax, dx
    sub eax, [t0]
    and eax, 0x00ffffff
    mov si, s_tmr
    call puts
    call hex32
    call crlf
done:
    mov si, s_end
    call puts
    mov dx, 0xf4                    ; QEMU's isa-debug-exit; serialboot.mjs stops on it
    out dx, al
    cli
    hlt
    jmp done

; Wait for the BIOS tick counter (0040:006C) to change.
tickedge:
    push es
    push ax
    xor ax, ax
    mov es, ax
    mov ax, [es:0x46c]
.w: hlt
    cmp ax, [es:0x46c]
    je .w
    pop ax
    pop es
    ret

; Copy the table at physical EAX to BX:0 (at most 32 KiB), print its signature, address and length,
; then its bytes. CF set if the address is 0.
table:
    test eax, eax
    jnz .ok
    stc
    ret
.ok:
    mov [taddr], eax
    mov [tseg], bx
    mov cx, 32                      ; the header first
    call copy
    mov es, [tseg]
    mov ecx, [es:4]
    cmp ecx, 0x8000
    jbe .lok
    mov ecx, 0x8000
.lok:
    mov [tlen], ecx
    inc cx
    shr cx, 1
    mov eax, [taddr]
    call copy
    mov si, s_tbl
    call puts
    mov es, [tseg]
    mov eax, [es:0]
    call putc
    shr eax, 8
    call putc
    shr eax, 8
    call putc
    shr eax, 8
    call putc
    mov al, ' '
    call putc
    mov eax, [taddr]
    call hex32
    mov al, ' '
    call putc
    mov eax, [tlen]
    call hex32
    call crlf
    mov cx, [tlen]
    xor si, si
    call hexdump
    clc
    ret

; INT 15h AH=87h: CX words from physical EAX to [tseg]:0.
copy:
    mov [gdt + 0x12], ax            ; source base 0-15
    shr eax, 16
    mov [gdt + 0x14], al            ; 16-23
    mov [gdt + 0x17], ah            ; 24-31
    movzx eax, word [tseg]
    shl eax, 4
    mov [gdt + 0x1a], ax
    shr eax, 16
    mov [gdt + 0x1c], al
    mov [gdt + 0x1f], ah
    push ds
    pop es
    mov si, gdt
    mov ah, 0x87
    int 0x15
    ret

; CX bytes at ES:SI, 32 to a line.
hexdump:
    jcxz .e
.line:
    mov bx, 32
.b: mov al, [es:si]
    call hex8
    inc si
    dec cx
    jz .last
    dec bx
    jnz .b
    call crlf
    jmp .line
.last:
    call crlf
.e: ret

puts:
    lodsb
    test al, al
    jz .e
    call putc
    jmp puts
.e: ret
crlf:
    mov al, 13
    call putc
    mov al, 10
    jmp putc
putc:
    push ax
    push dx
    mov ah, al
.w: mov dx, 0x3fd
    in al, dx
    test al, 0x20
    jz .w
    mov dx, 0x3f8
    mov al, ah
    out dx, al
    pop dx
    pop ax
    ret
hex32:
    push eax
    shr eax, 16
    call hex16
    pop eax
hex16:
    push ax
    mov al, ah
    call hex8
    pop ax
hex8:
    push ax
    shr al, 4
    call nib
    pop ax
    and al, 0x0f
nib:
    add al, '0'
    cmp al, '9'
    jbe .o
    add al, 'a' - '9' - 1
.o: jmp putc

rsdpseg: dw 0
rsdt:    dd 0
xsdt:    dd 0
facs:    dd 0
dsdt:    dd 0
taddr:   dd 0
tlen:    dd 0
tseg:    dw 0
t0:      dd 0
smicmd:  dw 0
acpien:  db 0
pm1aevt: dw 0
pm1acnt: dw 0
pmtmr:   dw 0
gdt:     dw 0, 0, 0, 0,  0, 0, 0, 0
         dw 0xffff, 0, 0x9300, 0,  0xffff, 0, 0x9300, 0
         dw 0, 0, 0, 0,  0, 0, 0, 0
e820buf: times 20 db 0
s_hello:  db 'ACPIDUMP', 13, 10, 0
s_e820:   db 'E820 ', 0
s_rsdsig: db 'RSD PTR '
s_rsdp:   db 'RSDP ', 0
s_nordsp: db 'RSDP none', 13, 10, 0
s_tbl:    db 'TABLE ', 0
s_cnt:    db 'PM1a_CNT ', 0
s_sts:    db ' PM1a_STS/EN ', 0
s_tmr:    db 'PM_TMR 18 ticks ', 0
s_end:    db 'END', 13, 10, 0

    times 512 * 17 - ($ - $$) db 0
