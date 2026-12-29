#!/bin/bash
# configs.sh: writes the race configurations of the comparison (verify/ini/*.ini): every track, different kinds of race, cars, numbers of opponents, levels and times of day
cd "$(dirname "$0")/ini"
mk() { printf '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType %s\nm_raceLaps %s\nm_aiCars %s\nm_gridPosition %s\nm_difficultyLevel %s\nm_secondsIntoDay %s\nm_track1Path tracks/%s\nm_track1ModelName %s\nm_carPath cars/%s\nm_carModelName %s\n' $3 $4 $5 $6 $7 $8 $2 $2 $9 $9 > $1.ini; }
#  name         track        kind laps ai grid level time car
mk bugatti      bugatti        2 2 23 24 2 41400 porsche70
mk brno         brno           2 1 23 12 3 75600 toyota3
mk catalunya    catalunya      5 2 10  1 1 21600 panoz11
mk catalunya_s  catalunya_s    6 3 23 20 2 64800 viper50
mk donnington   donnington     2 2 15 16 2 72000 nissan13
mk donnington_s donnington_s   1 3  0  1 2 36000 vertigo2
mk suzuka       suzuka         2 1 23 24 1     0 bigtruck
mk suzuka_m     suzuka_m       6 3  5  6 1 50400 lola27
mk suzuka_s     suzuka_s       2 3 23 10 3 28800 mercedes35
mk lemans       lemans         2 1 23 24 3 70200 jaguarxjr9
mk lemans_tt    lemans         1 1  0  1 2 18000 audi7
