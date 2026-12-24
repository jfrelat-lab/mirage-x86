; leaf.asm -- calls to tiny leaves on another page, which the recompiler takes into the caller's block (recompiler.js,
; leaf): `mov ebx,[esp]; ret`, and a PLT entry's indirect jump. Half way the leaf's bytes are rewritten and the jump's
; target changed: the calls after it must run the new ones. Status 0; 1: the leaf's sum is wrong; 2: the jump's.
; nasm -f bin tools/linux/leaf.asm -o leaf
bits 32
org 0x08048000
ehdr:   db 0x7f, "ELF", 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0
        dw 2, 3
        dd 1, start, phdr - ehdr, 0, 0
        dw 52, 32, 1, 0, 0, 0
phdr:   dd 1, 0, ehdr, ehdr, end - ehdr, 0x1010, 7, 0x1000
f1:     inc edi
        ret
f2:     add edi, 3
        ret
start:  mov dword [thunk], 0xc3241c8b   ; mov ebx,[esp]; ret
        mov word [stub], 0x25ff         ; jmp [ptr]
        mov dword [stub + 2], ptr
        mov dword [ptr], f1
        xor esi, esi
        xor edi, edi
        mov ecx, 60000
.next:  call thunk
.back:  movzx ebx, bx               ; its low half: 0x8000 and what .back is into the file
        add esi, ebx
        call stub
        cmp ecx, 30001
        jne .same
        mov dword [thunk], 0x90c3db31   ; xor ebx,ebx; ret
        mov dword [ptr], f2
.same:  dec ecx
        jnz .next
        mov ebx, 1
        cmp esi, 30000 * (0x8000 + .back - ehdr)
        jne .out
        inc ebx
        cmp edi, 30000 + 3 * 30000
        jne .out
        xor ebx, ebx
.out:   mov eax, 1
        int 80h
end:
thunk   equ ehdr + 0x1000               ; the page after, zeroed: bss
stub    equ thunk + 4
ptr     equ thunk + 12
