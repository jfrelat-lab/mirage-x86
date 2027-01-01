; testso64.asm — an x86-64 Android library as src/android loads one (loadSo64), in one segment: what it exports
; (answer, a function; table, data), what it imports (imp), its four kinds of RELA relocation and one constructor
; in DT_INIT_ARRAY, whose word only a RELATIVE relocation makes.
;
;   nasm -f bin tools/android/testso64.asm -o testso64.so      (its bytes are in tools/test.js)
bits 64
org 0
ehdr:   db 0x7f, 'ELF', 2, 1, 1, 0
        times 8 db 0
        dw 3, 62                          ; ET_DYN, x86-64
        dd 1
        dq 0                              ; e_entry
        dq phdr - ehdr                    ; e_phoff
        dq shdr - ehdr                    ; e_shoff
        dd 0
        dw 64, 56, 2, 64, 4, 3            ; ehsize, phentsize, phnum, shentsize, shnum, shstrndx
phdr:   dd 1, 7                           ; PT_LOAD, RWX
        dq 0, 0, 0, end - ehdr, end - ehdr, 0x1000
        dd 2, 6                           ; PT_DYNAMIC
        dq dynamic, dynamic, dynamic, dynend - dynamic, dynend - dynamic, 8
dynamic:
        dq 1, s_needed                    ; DT_NEEDED libc.so
        dq 5, strtab                      ; DT_STRTAB
        dq 6, symtab                      ; DT_SYMTAB
        dq 10, strend - strtab            ; DT_STRSZ
        dq 11, 24                         ; DT_SYMENT
        dq 7, rela                        ; DT_RELA
        dq 8, relaend - rela              ; DT_RELASZ
        dq 9, 24                          ; DT_RELAENT
        dq 23, jmprel                     ; DT_JMPREL
        dq 2, jmpend - jmprel             ; DT_PLTRELSZ
        dq 25, initarr                    ; DT_INIT_ARRAY
        dq 27, 8                          ; DT_INIT_ARRAYSZ
        dq 0, 0
dynend:
strtab: db 0
s_needed: equ $ - strtab
        db 'libc.so', 0
s_answer: equ $ - strtab
        db 'answer', 0
s_table: equ $ - strtab
        db 'table', 0
s_imp:  equ $ - strtab
        db 'imp', 0
strend:
        align 8, db 0
symtab: times 24 db 0                     ; the null symbol
        dd s_answer
        db 0x12, 0                        ; GLOBAL FUNC
        dw 1
        dq answer, 0
        dd s_table
        db 0x11, 0                        ; GLOBAL OBJECT
        dw 1
        dq table, 16
        dd s_imp
        db 0x12, 0                        ; GLOBAL FUNC, undefined
        dw 0
        dq 0, 0
symend:
rela:   dq table, 8, 0x1234               ; R_X86_64_RELATIVE: base + 0x1234
        dq table + 8, (2 << 32) | 1, 5    ; R_X86_64_64 table + 5
        dq got, (3 << 32) | 6, 0          ; R_X86_64_GLOB_DAT imp
        dq initarr, 8, ctor               ; R_X86_64_RELATIVE: the constructor
relaend:
jmprel: dq plt, (3 << 32) | 7, 0          ; R_X86_64_JUMP_SLOT imp
jmpend:
        align 8, db 0
table:  dq 0, 0
got:    dq 0
plt:    dq 0
initarr: dq 0
answer: mov eax, 42
        ret
ctor:   ret
shstr:  db 0, '.dynsym', 0, '.dynstr', 0, '.shstrtab', 0
        align 8, db 0
shdr:   times 64 db 0
        dd 1, 11                          ; .dynsym, SHT_DYNSYM
        dq 2, symtab, symtab, symend - symtab
        dd 2, 1
        dq 8, 24
        dd 9, 3                           ; .dynstr, SHT_STRTAB
        dq 2, strtab, strtab, strend - strtab
        dd 0, 0
        dq 1, 0
        dd 17, 3                          ; .shstrtab
        dq 0, shstr, shstr, shdr - shstr
        dd 0, 0
        dq 1, 0
end:
