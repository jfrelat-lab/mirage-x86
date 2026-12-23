; Four answers of Linux's files, as Docker i386 gives them (tools/test.js): a file's access time set apart from its
; modification time and brought up to date by a read (relatime), the empty path (ENOENT), lseek on a socket (ESPIPE),
; and 200,000 bytes written to the standard output at once.
;   nasm -f bin -o fileedge tools/linux/fileedge.asm
bits 32
        org 08048000h
ehdr:   db 7fh,"ELF",1,1,1,0,0,0,0,0,0,0,0,0
        dw 2, 3
        dd 1, start, phdr-$$, 0, 0
        dw 52, 32, 1, 0, 0, 0
phdr:   dd 1, 0, $$, $$, filesize, filesize+300000, 7, 1000h
%macro sys 1-6
%if %0 > 1
        mov ebx, %2
%endif
%if %0 > 2
        mov ecx, %3
%endif
%if %0 > 3
        mov edx, %4
%endif
        mov eax, %1
        int 80h
%endmacro
start:  sys 5, file, 1102o, 644o        ; open(O_RDWR|O_CREAT|O_TRUNC)
        mov esi, eax
        sys 4, esi, file, 4
        sys 30, file, tv             ; utime: 1000, 2000
        call show
        sys 19, esi, 0, 0
        sys 3, esi, buf, 4              ; a read of a file not read since it was modified
        sys 195, file, buf              ; its access time is now: past 2000, not the time itself
        cmp dword [buf+64], 2000
        seta al
        movzx eax, al
        call hex
        sys 5, empty, 0, 0              ; open("")
        call hex
        sys 12, empty                   ; chdir("")
        call hex
        sys 195, empty, buf             ; stat64("")
        call hex
        mov dword [args], 1             ; socketpair(AF_UNIX, SOCK_STREAM)
        mov dword [args+4], 1
        mov dword [args+8], 0
        mov dword [args+12], pair
        sys 102, 8, args
        sys 19, dword [pair], 0, 1      ; lseek
        call hex
        sys 4, 1, big, 200000
        push eax
        call nl
        pop eax
        call hex
        sys 10, file
        sys 1, 0
show:   sys 195, file, buf
        mov eax, [buf+64]
        call hex
        mov eax, [buf+72]
hex:    mov edi, line
        mov ecx, 8
.d:     rol eax, 4
        mov edx, eax
        and edx, 15
        mov dl, [digits+edx]
        mov [edi], dl
        inc edi
        loop .d
        sys 4, 1, line, 9
        ret
nl:     sys 4, 1, line+8, 1
        ret
file:   db "/tmp/fileedge",0
empty:  db 0
tv:     dd 1000, 2000
digits: db "0123456789abcdef"
line:   db "00000000",10
filesize equ $-$$
        absolute $
args:   resd 4
pair:   resd 2
buf:    resb 128
big:    resb 200000
