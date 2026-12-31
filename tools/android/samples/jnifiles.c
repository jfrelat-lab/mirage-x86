/* jnifiles.c -- an Android native library for PRISM (tools/test.js): JNI_OnLoad registers Files.copy(String, String),
 * which reads the first file (the application's Java wrote it) and writes it to the second, upper-cased, returning how
 * many bytes it copied, -1 when the first cannot be opened. */
#include <jni.h>
#include <stdio.h>
#include <ctype.h>

static jint copy(JNIEnv *env, jclass cls, jstring from, jstring to) {
  const char *a = (*env)->GetStringUTFChars(env, from, 0), *b = (*env)->GetStringUTFChars(env, to, 0);
  FILE *in = fopen(a, "rb"), *out;
  int n = 0, c;
  if (!in) return -1;
  out = fopen(b, "wb");
  while ((c = fgetc(in)) != EOF) { fputc(toupper(c), out); n++; }
  fclose(in); fclose(out);
  (*env)->ReleaseStringUTFChars(env, from, a); (*env)->ReleaseStringUTFChars(env, to, b);
  return n;
}

static JNINativeMethod methods[] = { { "copy", "(Ljava/lang/String;Ljava/lang/String;)I", (void *)copy } };

JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *reserved) {
  JNIEnv *env;
  if ((*vm)->GetEnv(vm, (void **)&env, JNI_VERSION_1_6) != JNI_OK) return -1;
  (*env)->RegisterNatives(env, (*env)->FindClass(env, "Files"), methods, 1);
  return JNI_VERSION_1_6;
}
