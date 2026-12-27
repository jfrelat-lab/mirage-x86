// Demo.java — an Android application made for MIRAGE's tests: views laid out in code, a view that draws itself, a surface
// a thread draws on, a Handler's messages, a dialog, a setting kept, another activity and its answer; and, started on
// its own (Lists), a grid and a list of rows from their adapters, with OpenGL ES 2 from buffers beside them.
package test;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.opengl.*;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.nio.*;

public class Demo extends Activity implements View.OnClickListener {
    TextView count; int clicks; Button more, ask, go; Dial dial; Field field;

    /** Draws a needle that turns, and what a touch told it. */
    static class Dial extends View {
        final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG); final RectF box = new RectF(); String told = "none"; int turned;
        Dial(Context c) { super(c); ink.setTextSize(20); ink.setColor(Color.rgb(255, 128, 0)); }
        protected void onMeasure(int w, int h) { setMeasuredDimension(MeasureSpec.getSize(w), 100); }
        protected void onDraw(Canvas c) {
            if (Thread.currentThread().getName().equals("field")) told = "drawn by the field's thread"; box.set(0, 0, getWidth(), getHeight()); c.drawRect(box, ink); c.save(); c.translate(50, 50); c.rotate(90 * turned); c.drawText("needle", 30, 0, ink); c.restore(); c.drawText(told + " " + getWidth() + "x" + getHeight(), 10, 90, ink);
        }
        public boolean onTouchEvent(MotionEvent e) { if (e.getAction() == MotionEvent.ACTION_DOWN) { told = "down " + (int) e.getX() + "," + (int) e.getY(); turned++; invalidate(); } return true; }
    }

    /** A thread of its own draws here: it waits to be told of each beat. */
    static class Field extends SurfaceView implements SurfaceHolder.Callback, Runnable {
        final Object lock = new Object(); int beats, drawn; boolean on; Thread thread; final Paint ink = new Paint();
        Field(Context c) { super(c); getHolder().addCallback(this); ink.setTextSize(20); }
        public void surfaceCreated(SurfaceHolder h) { on = true; thread = new Thread(this, "field"); thread.start(); }
        public void surfaceChanged(SurfaceHolder h, int f, int w, int n) { beat(); }
        public void surfaceDestroyed(SurfaceHolder h) { on = false; beat(); try { thread.join(); } catch (InterruptedException e) { } }
        void beat() { synchronized (lock) { beats++; lock.notifyAll(); } }
        public void run() {
            while (on) {
                synchronized (lock) { while (on && drawn == beats) try { lock.wait(); } catch (InterruptedException e) { } drawn = beats; }
                Canvas c = getHolder().lockCanvas(); if (c == null) continue; c.drawColor(Color.BLACK); c.drawText(Thread.currentThread().getName() + " " + drawn, 5, 25, ink); getHolder().unlockCanvasAndPost(c);
            }
        }
    }

    final Handler beat = new Handler() { public void handleMessage(Message m) { field.beat(); if (m.what < 3) sendEmptyMessageDelayed(m.what + 1, 100); } };

    protected void onCreate(Bundle b) {
        super.onCreate(b); clicks = getPreferences(MODE_PRIVATE).getInt("clicks", 0);
        LinearLayout all = new LinearLayout(this), row = new LinearLayout(this); all.setOrientation(LinearLayout.VERTICAL);
        more = button("more"); ask = button("ask"); go = button("go"); LinearLayout.LayoutParams third = new LinearLayout.LayoutParams(0, 60, 1); row.addView(more, third); row.addView(ask, third); row.addView(go, third); all.addView(row, new LinearLayout.LayoutParams(-1, -2));
        count = new TextView(this); count.setTextSize(20); all.addView(count, new LinearLayout.LayoutParams(-1, -2)); all.addView(dial = new Dial(this)); all.addView(field = new Field(this), new LinearLayout.LayoutParams(-1, 0, 1)); setContentView(all); shown(); beat.sendEmptyMessageDelayed(1, 100);
    }
    Button button(String t) { Button b = new Button(this); b.setText(t); b.setOnClickListener(this); return b; }
    void shown() { count.setText(String.format("%d clicks", clicks)); }
    public void onClick(View v) {
        if (v == more) { clicks++; shown(); getPreferences(MODE_PRIVATE).edit().putInt("clicks", clicks).commit(); }
        else if (v == ask) new AlertDialog.Builder(this).setTitle("Sure?").setPositiveButton("Yes", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int n) { clicks = 100; shown(); } }).setNegativeButton("No", null).show();
        else startActivityForResult(new Intent(this, Other.class).putExtra("from", clicks), 7);
    }
    protected void onActivityResult(int code, int result, Intent i) { count.setText("answer " + code + " " + result + " " + i.getStringExtra("said")); }

    public static class Other extends Activity {
        protected void onCreate(Bundle b) { super.onCreate(b); Button x = new Button(this); final int n = getIntent().getIntExtra("from", -1); x.setText("other " + n); x.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { setResult(RESULT_OK, new Intent().putExtra("said", "back" + n)); finish(); } }); setContentView(x); }
    }

    public static class Lists extends Activity implements AdapterView.OnItemClickListener {
        ArrayAdapter<String> names; int picked = -1;
        final BaseAdapter rows = new BaseAdapter() {
            public int getCount() { return picked + 2; }
            public Object getItem(int i) { return i; }
            public long getItemId(int i) { return i; }
            public View getView(int i, View old, android.view.ViewGroup up) { TextView t = new TextView(Lists.this); t.setText("row " + i); return t; }
        };
        protected void onCreate(Bundle b) {
            super.onCreate(b); LinearLayout all = new LinearLayout(this); all.setOrientation(LinearLayout.VERTICAL);
            GridView grid = new GridView(this); grid.setNumColumns(2); names = new ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, new java.util.ArrayList<String>(java.util.Arrays.asList("one", "two", "three"))); grid.setAdapter(names); grid.setOnItemClickListener(this);
            ListView list = new ListView(this); list.setAdapter(rows); GLSurfaceView gl = new GLSurfaceView(this); gl.setEGLContextClientVersion(2); gl.setRenderer(new Triangle());
            all.addView(grid, new LinearLayout.LayoutParams(-1, -2)); all.addView(list, new LinearLayout.LayoutParams(-1, 200)); all.addView(gl, new LinearLayout.LayoutParams(-1, 0, 1)); setContentView(all);
        }
        public void onItemClick(AdapterView<?> v, View row, int i, long id) { if (i > 99) new android.app.Later(this).go(); picked = i; names.add("not " + names.getItem(i)); rows.notifyDataSetChanged(); }
    }

    static class Triangle implements GLSurfaceView.Renderer {
        int program;
        int shader(int kind, String s) { int n = GLES20.glCreateShader(kind); GLES20.glShaderSource(n, s); GLES20.glCompileShader(n); return n; }
        public void onSurfaceCreated(javax.microedition.khronos.opengles.GL10 g, javax.microedition.khronos.egl.EGLConfig c) {
            program = GLES20.glCreateProgram(); GLES20.glAttachShader(program, shader(GLES20.GL_VERTEX_SHADER, "attribute vec4 at; void main() { gl_Position = at; }")); GLES20.glAttachShader(program, shader(GLES20.GL_FRAGMENT_SHADER, "precision mediump float; uniform lowp vec4 ink; void main() { gl_FragColor = ink; }")); GLES20.glLinkProgram(program);
            FloatBuffer f = ByteBuffer.allocateDirect(24).order(ByteOrder.nativeOrder()).asFloatBuffer(); f.put(new float[] { 0, 1, -1, -1, 1, -1 }).position(0); int[] id = new int[1]; GLES20.glGenBuffers(1, id, 0); GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, id[0]); GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, 24, f, GLES20.GL_STATIC_DRAW);
        }
        public void onSurfaceChanged(javax.microedition.khronos.opengles.GL10 g, int w, int h) { GLES20.glViewport(0, 0, w, h); }
        /** A name GL10 has too, and that waits: GL10's answer is taken as one that may. */
        static class Late { String glGetString(int n) { try { Thread.sleep(1); } catch (InterruptedException e) { } return "late"; } }
        public void onDrawFrame(javax.microedition.khronos.opengles.GL10 g) { if (new Late().glGetString(1).length() + g.glGetString(0x1F01).length() < 5) return; GLES20.glUseProgram(program); int at = GLES20.glGetAttribLocation(program, "at"); GLES20.glEnableVertexAttribArray(at); GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, 0); GLES20.glUniform4fv(GLES20.glGetUniformLocation(program, "ink"), 1, new float[] { 9, 1, .5f, 0, 1 }, 1); GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3); }
    }
}
