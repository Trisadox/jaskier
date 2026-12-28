# Media3, WorkManager and Capacitor bring their own rules. These cover what they cannot know about.

# Capacitor finds the plugin's methods and permission callback by reflection.
-keep class io.github.trisadox.jaskier.JaskierPlugin { *; }

# Readable stack traces; the mapping file translates the rest.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
