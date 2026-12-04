; access.asm — access(2) and faccessat(2) as root sees them: a file made 0640 is readable and writable but not
; executable (X_OK: EACCES), chmod 0750 makes it so, a directory is searchable, a missing name is ENOENT. Each
; answer printed as a signed number, one line each; Docker i386 prints the reference (tools/test.js compares).
; Ruby's File.executable? of a file chmod'ed 0640 said true.
;
;   nasm -f bin tools/linux/access.asm -o ACCESS
        bits    32
        org     0x08048000
ehdr:   db      0x7f, 'ELF', 1, 1, 1, 0
        times 8 db 0
        dw      2, 3
        dd      1, _start, phdr - $$, 0, 0
        dw      ehsize, phsize, 1, 0, 0, 0
ehsize  equ     $ - ehdr
phdr:   dd      1, 0, $$, $$, filesz, memsz, 7, 0x1000
phsize  equ     $ - phdr
obuf    equ     $$ + 0x2000
_start: mov     edi, obuf
        mov     eax, 5                           ; open("/tmp/acc", O_CREAT|O_WRONLY|O_TRUNC, 0640)
        mov     ebx, fname
        mov     ecx, 0x241
        mov     edx, 0o640
        int     0x80
        mov     ebx, eax
        mov     eax, 6                           ; close
        int     0x80
        mov     eax, 15                          ; chmod 0640 (the umask aside)
        mov     ebx, fname
        mov     ecx, 0o640
        int     0x80
        mov     ecx, 0                           ; F_OK
        call    acc
        mov     ecx, 4                           ; R_OK
        call    acc
        mov     ecx, 2                           ; W_OK
        call    acc
        mov     ecx, 1                           ; X_OK
        call    acc
        mov     ecx, 7                           ; R_OK|W_OK|X_OK
        call    acc
        mov     eax, 307                         ; faccessat(AT_FDCWD, "/tmp/acc", X_OK, 0)
        mov     ebx, -100
        mov     ecx, fname
        mov     edx, 1
        xor     esi, esi
        int     0x80
        call    num
        mov     eax, 15                          ; chmod 0750
        mov     ebx, fname
        mov     ecx, 0o750
        int     0x80
        mov     ecx, 1
        call    acc
        mov     eax, 15                          ; chmod 0644
        mov     ebx, fname
        mov     ecx, 0o644
        int     0x80
        mov     ecx, 1
        call    acc
        mov     eax, 33                          ; access("/tmp", X_OK): a directory
        mov     ebx, tmpd
        mov     ecx, 1
        int     0x80
        call    num
        mov     eax, 33                          ; access("/tmp/none", F_OK)
        mov     ebx, none
        xor     ecx, ecx
        int     0x80
        call    num
        mov     edx, edi                         ; write(1, out, len)
        sub     edx, obuf
        mov     ecx, obuf
        mov     ebx, 1
        mov     eax, 4
        int     0x80
        mov     eax, 1
        xor     ebx, ebx
        int     0x80
acc:    mov     eax, 33                          ; access(fname, ecx), then its answer printed
        mov     ebx, fname
        int     0x80
num:    test    eax, eax                         ; eax as a signed decimal number and a newline
        jns     .pos
        mov     byte [edi], '-'
        inc     edi
        neg     eax
.pos:   mov     ecx, 10
        xor     ebx, ebx
.d:     xor     edx, edx
        div     ecx
        push    edx
        inc     ebx
        test    eax, eax
        jnz     .d
.o:     pop     eax
        add     al, '0'
        mov     [edi], al
        inc     edi
        dec     ebx
        jnz     .o
        mov     byte [edi], 10
        inc     edi
        ret
fname:  db      '/tmp/acc', 0
tmpd:   db      '/tmp', 0
none:   db      '/tmp/none', 0
filesz  equ     $ - $$
memsz   equ     0x4000
